import { createHash, randomUUID } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { getVerifiedCityUserId } from '@/lib/city-session';
import { CityAccessError, withCityTenant } from '@/lib/city-tenant';
import { readGemiProfile } from '@/lib/city-gemi-publicity';
import { canImportRegistry, normalizeVat, type RegistryLookup, type VatIdentity, type VatLookupResult } from '@/lib/city-vat-fields';
import { checkVies } from '@/lib/city-vat-providers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const json = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

async function readLookupRequest(req: NextRequest): Promise<Record<string, unknown> | null> {
  const maxBytes = 48 * 1024;
  if (!req.body || Number(req.headers.get('content-length')) > maxBytes) return null;
  const reader = req.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0;
  let body = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        const data = JSON.parse(body + decoder.decode());
        return data && typeof data === 'object' && !Array.isArray(data) ? data : null;
      }
      bytes += value.byteLength;
      if (bytes > maxBytes) return null;
      body += decoder.decode(value, { stream: true });
    }
  } catch { return null; }
  finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

type Stored = { result: RegistryLookup | VatLookupResult | null; request_id: string; requested_at: Date; pending: boolean };

async function lookUpVies(userId: string, org: string, identity: VatIdentity) {
  // Concurrent requests and restarts reuse the reservation before contacting VIES.
  const source = 'vies' as const;
  const hash = createHash('sha256').update(identity.country + ':' + identity.vat).digest('hex');
  const requestId = randomUUID();
  const claim = await withCityTenant(userId, org, 'read', async (db, organizationId) => {
    const reserved = await db.query<{ requested_at: Date }>(
      'INSERT INTO city_crm.client_vat_checks (organization_id,provider,subject_key,request_id) ' +
      'VALUES ($1,$2,$3,$4) ON CONFLICT (organization_id,provider,subject_key) DO UPDATE ' +
      'SET request_id=EXCLUDED.request_id,requested_at=EXCLUDED.requested_at,result=NULL ' +
      "WHERE client_vat_checks.requested_at <= now() - interval '24 hours' RETURNING requested_at",
      [organizationId, source, hash, requestId]
    );
    if (reserved.rows.length) return { requestedAt: reserved.rows[0].requested_at, existing: null };
    const { rows } = await db.query<Stored>(
      "SELECT result,request_id,requested_at,requested_at > now() - interval '30 seconds' AS pending " +
      'FROM city_crm.client_vat_checks WHERE organization_id=$1 AND provider=$2 AND subject_key=$3',
      [organizationId, source, hash]
    );
    return { requestedAt: rows[0].requested_at, existing: rows[0] };
  });
  if (claim.existing) {
    const saved = claim.existing.result;
    const lookup: RegistryLookup = saved && 'identity' in saved ? saved : {
      identity, source, result: saved ?? { status: claim.existing.pending ? 'pending' : 'unavailable' }
    };
    // Older VIES results can be displayed but contain no importable fiscal identity.
    const approvalId = saved && 'identity' in saved && canImportRegistry(lookup) ? claim.existing.request_id : null;
    return { ...lookup, requestedAt: claim.requestedAt, approvalId, cached: true };
  }
  const lookup = { identity, source, result: await checkVies(identity) };
  await withCityTenant(userId, org, 'read', async (db, organizationId) => {
    await db.query('UPDATE city_crm.client_vat_checks SET result=$5::jsonb ' +
      'WHERE organization_id=$1 AND provider=$2 AND subject_key=$3 AND request_id=$4',
    [organizationId, source, hash, requestId, JSON.stringify(lookup)]);
  });
  return { ...lookup, requestedAt: claim.requestedAt,
    approvalId: canImportRegistry(lookup) ? requestId : null, cached: false };
}

async function prepareGemiImport(userId: string, org: string, lookup: RegistryLookup) {
  const snapshot = JSON.stringify(lookup);
  const hash = createHash('sha256').update('publicity:' + userId + ':' + snapshot).digest('hex');
  return withCityTenant(userId, org, 'read', async (db, organizationId) => {
    const requestId = randomUUID();
    const { rows } = await db.query<{ request_id: string; requested_at: Date }>(
      'INSERT INTO city_crm.client_vat_checks (organization_id,provider,subject_key,request_id) ' +
      "VALUES ($1,'gemi',$2,$3) ON CONFLICT (organization_id,provider,subject_key) DO UPDATE " +
      "SET request_id=CASE WHEN client_vat_checks.requested_at <= now() - interval '24 hours' " +
      'THEN EXCLUDED.request_id ELSE client_vat_checks.request_id END, ' +
      "requested_at=CASE WHEN client_vat_checks.requested_at <= now() - interval '24 hours' " +
      'THEN EXCLUDED.requested_at ELSE client_vat_checks.requested_at END RETURNING request_id,requested_at',
      [organizationId, hash, requestId]
    );
    const approval = rows[0];
    if (approval.request_id === requestId) {
      await db.query('UPDATE city_crm.client_vat_checks SET result=$4::jsonb ' +
        "WHERE organization_id=$1 AND provider='gemi' AND subject_key=$2 AND request_id=$3",
        [organizationId, hash, requestId, snapshot]);
    }
    return { ...lookup, requestedAt: approval.requested_at, approvalId: approval.request_id,
      cached: approval.request_id !== requestId };
  });
}

export async function POST(req: NextRequest) {
  if (process.env.CITY_CRM_ENABLED !== 'true') return json({ code: 'CRM_DISABLED' }, 503);
  try {
    const userId = await getVerifiedCityUserId(req);
    if (!userId) return json({ code: 'UNAUTHORIZED' }, 401);
    if (req.headers.get('origin') !== process.env.BETTER_AUTH_URL) return json({ code: 'INVALID_ORIGIN' }, 403);
    if (req.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json')
      return json({ code: 'JSON_REQUIRED' }, 415);
    const body = await readLookupRequest(req);
    const identity = normalizeVat(body?.country, body?.vat);
    if (!body || !identity || (body.action !== 'publicity' && body.action !== 'vies'))
      return json({ code: 'INVALID_LOOKUP' }, 400);
    const org = await withCityTenant(userId, req.headers.get('x-city-organization-id'), 'read',
      async (_db, organizationId, role) => {
        if (role !== 'owner' && role !== 'admin') throw new CityAccessError(403, 'Requires CITY owner/admin');
        return organizationId;
      });
    if (body.action === 'publicity') {
      const profile = readGemiProfile(identity, body.sourceUrl, body.profileText);
      if ('code' in profile) return json(profile, 400);
      return json(await prepareGemiImport(userId, org, profile.lookup));
    }
    if (identity.country === 'EL' && body.publicityOutcome !== 'not_found')
      return json({ code: 'PUBLICITY_SEARCH_REQUIRED' }, 400);
    return json(await lookUpVies(userId, org, identity));
  } catch (error) {
    if (error instanceof CityAccessError && error.status < 500) return json({ code: 'CITY_ACCESS' }, error.status);
    return json({ code: 'LOOKUP_UNAVAILABLE' }, 503);
  }
}

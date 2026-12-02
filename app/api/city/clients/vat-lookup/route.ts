import { createHash, randomUUID } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { getVerifiedCityUserId } from '@/lib/city-session';
import { CityAccessError, withCityTenant } from '@/lib/city-tenant';
import { normalizeVat, type VatLookupResult, type VatProvider } from '@/lib/city-vat-fields';
import { bizListKeyFor, checkBizList, checkVies } from '@/lib/city-vat-providers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const maxPayload = 256;
const json = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

async function readLookup(req: NextRequest) {
  if (!req.body || Number(req.headers.get('content-length')) > maxPayload) return null;
  const reader = req.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0;
  let body = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        const data = JSON.parse(body + decoder.decode());
        const identity = normalizeVat(data?.country, data?.vat);
        const provider: VatProvider | null = data?.provider === 'vies' || data?.provider === 'bizlist' ? data.provider : null;
        if (!identity || !provider || (provider === 'bizlist' && identity.country !== 'EL')) return null;
        return { identity, provider };
      }
      bytes += value.byteLength;
      if (bytes > maxPayload) return null;
      body += decoder.decode(value, { stream: true });
    }
  } catch {
    return null;
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

type CachedLookup = { result: VatLookupResult | null; requested_at: Date; pending: boolean };
type LookupClaim =
  | { kind: 'new'; organizationId: string; requestedAt: Date; key: string | null }
  | { kind: 'cached'; requestedAt: Date; result: VatLookupResult }
  | { kind: 'not_configured' };

export async function POST(req: NextRequest) {
  if (process.env.CITY_CRM_ENABLED !== 'true') return json({ code: 'CRM_DISABLED' }, 503);
  try {
    const userId = await getVerifiedCityUserId(req);
    if (!userId) return json({ code: 'UNAUTHORIZED' }, 401);
    if (req.headers.get('origin') !== process.env.BETTER_AUTH_URL) return json({ code: 'INVALID_ORIGIN' }, 403);
    if (req.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json')
      return json({ code: 'JSON_REQUIRED' }, 415);
    const lookup = await readLookup(req);
    if (!lookup) return json({ code: 'INVALID_LOOKUP' }, 400);
    const { identity, provider } = lookup;
    const subjectKey = createHash('sha256').update(identity.country + ':' + identity.vat).digest('hex');
    const requestId = randomUUID();

    // Reserve the lookup before contacting the provider. A timeout or a restarted
    // app must not immediately resend the same verification or paid request.
    const claim = await withCityTenant<LookupClaim>(userId, req.headers.get('x-city-organization-id'), 'read',
      async (db, organizationId, role) => {
        if (role !== 'owner' && role !== 'admin') throw new CityAccessError(403, 'Requires CITY owner/admin');
        const key = provider === 'bizlist' ? bizListKeyFor(organizationId) : null;
        if (provider === 'bizlist' && !key) return { kind: 'not_configured' };
        const reservation = await db.query<{ requested_at: Date }>(
          'INSERT INTO city_crm.client_vat_checks (organization_id,provider,subject_key,request_id) ' +
          'VALUES ($1,$2,$3,$4) ON CONFLICT (organization_id,provider,subject_key) DO UPDATE ' +
          'SET request_id=EXCLUDED.request_id,requested_at=EXCLUDED.requested_at,result=NULL ' +
          "WHERE client_vat_checks.requested_at <= now() - interval '24 hours' RETURNING requested_at",
          [organizationId, provider, subjectKey, requestId]
        );
        if (reservation.rows.length)
          return { kind: 'new', organizationId, requestedAt: reservation.rows[0].requested_at, key };
        const existing = await db.query<CachedLookup>(
          "SELECT result,requested_at,requested_at > now() - interval '30 seconds' AS pending " +
          'FROM city_crm.client_vat_checks WHERE organization_id=$1 AND provider=$2 AND subject_key=$3',
          [organizationId, provider, subjectKey]
        );
        const cached = existing.rows[0];
        return { kind: 'cached', requestedAt: cached.requested_at,
          result: cached.result ?? { status: cached.pending ? 'pending' : 'unavailable' } };
      });
    if (claim.kind === 'not_configured') return json({ code: 'BIZLIST_NOT_CONFIGURED' }, 503);
    if (claim.kind === 'cached') return json({ result: claim.result, requestedAt: claim.requestedAt, cached: true });

    const result = claim.key ? await checkBizList(identity, claim.key) : await checkVies(identity);
    await withCityTenant(userId, claim.organizationId, 'read', async (db, organizationId) => {
      await db.query(
        'UPDATE city_crm.client_vat_checks SET result=$5::jsonb ' +
        'WHERE organization_id=$1 AND provider=$2 AND subject_key=$3 AND request_id=$4',
        [organizationId, provider, subjectKey, requestId, JSON.stringify(result)]
      );
    });
    return json({ result, requestedAt: claim.requestedAt, cached: false });
  } catch (error) {
    if (error instanceof CityAccessError && error.status < 500) return json({ code: 'CITY_ACCESS' }, error.status);
    return json({ code: 'LOOKUP_UNAVAILABLE' }, 503);
  }
}

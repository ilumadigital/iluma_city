import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { getVerifiedCityUserId } from '@/lib/city-session';
import { CityAccessError, withCityTenant } from '@/lib/city-tenant';
import { validateClientDetails } from '@/lib/city-client-fields';
import { canImportRegistry, normalizeVat, type RegistryLookup } from '@/lib/city-vat-fields';
import { normalizedName } from '@/lib/timologio-clients';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const json = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export async function POST(req: NextRequest) {
  if (process.env.CITY_CRM_ENABLED !== 'true') return json({ code: 'CRM_DISABLED' }, 503);
  try {
    const userId = await getVerifiedCityUserId(req);
    if (!userId) return json({ code: 'UNAUTHORIZED' }, 401);
    if (req.headers.get('origin') !== process.env.BETTER_AUTH_URL) return json({ code: 'INVALID_ORIGIN' }, 403);
    if (req.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json')
      return json({ code: 'JSON_REQUIRED' }, 415);
    if (Number(req.headers.get('content-length')) > 2048) return json({ code: 'INVALID_APPROVAL' }, 413);
    const body = await req.json();
    const approvalId = body?.approvalId;
    if (typeof approvalId !== 'string' || !uuid.test(approvalId)) return json({ code: 'INVALID_APPROVAL' }, 400);
    const result = await withCityTenant(userId, req.headers.get('x-city-organization-id'), 'write',
      async (db, org, role) => {
        if (role !== 'owner' && role !== 'admin') throw new CityAccessError(403, 'CITY_ACCESS');
        await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [org]);
        const approvalKey = 'registry-' + approvalId;
        const previous = await db.query<{ client_id: string }>(
          'SELECT client_id FROM city_crm.client_changes WHERE organization_id=$1 AND idempotency_key=$2',
          [org, approvalKey]
        );
        if (previous.rows.length) return { clientId: previous.rows[0].client_id, outcome: 'already_imported' };
        const cached = await db.query<{ result: RegistryLookup }>(
          "SELECT result FROM city_crm.client_vat_checks WHERE organization_id=$1 AND request_id=$2 AND provider IN ('vies','gemi') " +
          "AND requested_at > now() - interval '24 hours'",
          [org, approvalId]
        );
        const lookup = cached.rows[0]?.result;
        const identity = normalizeVat(lookup?.identity?.country, lookup?.identity?.vat);
        if (!lookup?.result || !identity || !['gemi','vies'].includes(lookup.source) || (lookup.source==='gemi' && (identity.country!=='EL' || lookup.result.verification!=='official_api')) || !canImportRegistry(lookup))
          throw new CityAccessError(409, 'APPROVAL_EXPIRED');
        const entry = lookup.result;
        const name = entry.name || body.name;
        const details = validateClientDetails({
          name, trade_name: entry.title, city: entry.city ?? null, phone: entry.phone ?? null,
          email: entry.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(entry.email) ? entry.email : null
        });
        const dbCountry = identity.country === 'EL' ? 'GR' : identity.country;
        const matched = await db.query(
          "SELECT c.id,c.name,c.city,c.email,c.phone,c.version,c.deleted_at,b.registry_data->>'registration' AS registration " +
          'FROM city_crm.client_billing_profiles b JOIN city_crm.clients c ' +
          'ON c.id=b.client_id AND c.organization_id=b.organization_id ' +
          'WHERE b.organization_id=$1 AND b.vat_country=$2 AND b.vat_number=$3 FOR UPDATE OF c',
          [org, dbCountry, identity.vat]
        );
        const before = matched.rows[0];
        if (before?.deleted_at) throw new CityAccessError(409, 'CLIENT_ARCHIVED');
        if (typeof before?.registration === 'string' && entry.registration &&
            before.registration.padStart(12, '0') !== entry.registration.padStart(12, '0'))
          throw new CityAccessError(409, 'GEMI_REGISTRATION_CONFLICT');
        if (!before) {
          const names = await db.query<{ name: string }>(
            'SELECT name FROM city_crm.clients WHERE organization_id=$1 AND deleted_at IS NULL', [org]);
          if (names.rows.some(row => normalizedName(row.name) === normalizedName(details.name)))
            throw new CityAccessError(409, 'POSSIBLE_DUPLICATE');
        }
        const saved = before ? await db.query(
          'UPDATE city_crm.clients SET trade_name=COALESCE(trade_name,$7),city=COALESCE(city,$1),email=COALESCE(email,$2),phone=COALESCE(phone,$3),' +
          'version=version+1,updated_at=now(),edited_at=now(),edited_by=$4 WHERE id=$5 AND organization_id=$6 ' +
          'RETURNING id,name,trade_name,city,email,phone,version',
          [details.city, details.email, details.phone, userId, before.id, org, details.trade_name]
        ) : await db.query(
          'INSERT INTO city_crm.clients (organization_id,name,city,email,phone,idempotency_key,trade_name) ' +
          'VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id,name,trade_name,city,email,phone,version',
          [org, details.name, details.city, details.email, details.phone, approvalKey, details.trade_name]
        );
        const client = saved.rows[0];
        await db.query(
          'INSERT INTO city_crm.client_billing_profiles ' +
          '(organization_id,client_id,vat_country,vat_number,billing_address,created_by,registry_source,registry_data) ' +
          'VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb) ON CONFLICT (organization_id,client_id) DO UPDATE SET ' +
          'billing_address=COALESCE(client_billing_profiles.billing_address,EXCLUDED.billing_address), ' +
          "registry_source=CASE WHEN client_billing_profiles.registry_source='gemi' THEN 'gemi' ELSE EXCLUDED.registry_source END, " +
          "registry_data=CASE WHEN client_billing_profiles.registry_source='gemi' THEN " +
          "CASE WHEN EXCLUDED.registry_source='vies' THEN client_billing_profiles.registry_data " +
          "ELSE COALESCE(client_billing_profiles.registry_data,'{}'::jsonb) || jsonb_strip_nulls(EXCLUDED.registry_data) END " +
          'ELSE EXCLUDED.registry_data END',
          [org, client.id, dbCountry, identity.vat, entry.address ?? null, userId, lookup.source, JSON.stringify(entry)]
        );
        await db.query(
          'INSERT INTO city_crm.client_changes ' +
          '(organization_id,client_id,actor_user_id,action,request_payload,before_state,after_state,idempotency_key) ' +
          'VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7::jsonb,$8)',
          [org, client.id, userId, before ? 'edit' : 'create', JSON.stringify({
            source: lookup.source, verification: entry.verification, sourceUrl: entry.sourceUrl
          }),
            JSON.stringify(before ?? {}), JSON.stringify(client), approvalKey]
        );
        return { clientId: client.id, outcome: before ? 'updated' : 'created' };
      });
    return json(result, result.outcome === 'created' ? 201 : 200);
  } catch (error) {
    if (error instanceof CityAccessError && error.status < 500) return json({ code: error.message }, error.status);
    if (error instanceof SyntaxError) return json({ code: 'INVALID_APPROVAL' }, 400);
    if (error && typeof error === 'object' && 'code' in error && error.code === '23505')
      return json({ code: 'POSSIBLE_DUPLICATE' }, 409);
    return json({ code: 'IMPORT_UNAVAILABLE' }, 503);
  }
}

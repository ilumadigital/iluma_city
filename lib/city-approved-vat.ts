import 'server-only';
import type { PoolClient } from 'pg';
import { CityAccessError } from './city-tenant';
import { normalizeVat, canImportRegistry, type RegistryLookup } from './city-vat-fields';

export async function approvedVat(db: PoolClient, org: string, value: unknown) {
  const input = value as Record<string, unknown> | null;
  const requested = normalizeVat(input?.country, input?.vat);
  if (
    !requested ||
    typeof input?.approvalId !== 'string' ||
    !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(input.approvalId)
  )
    throw new CityAccessError(400, 'Χρειάζεται επιβεβαιωμένο ΑΦΜ.');
  await db.query(
    "SELECT set_config('app.city_registry','on',true),pg_advisory_xact_lock(hashtextextended($1,0))",
    [org],
  );
  const {
    rows: [row],
  } = await db.query<{ result: RegistryLookup }>(
    `
 SELECT result FROM city_crm.client_vat_checks WHERE organization_id=$1 AND request_id=$2
 AND provider=result->>'source' AND requested_at>now()-interval '24 hours' FOR SHARE`,
    [org, input.approvalId],
  );
  const saved = row?.result;
  if (
    !saved?.result ||
    !saved.identity ||
    !canImportRegistry(saved) ||
    saved.identity.country !== requested.country ||
    saved.identity.vat !== requested.vat ||
    saved.source !== input.source
  )
    throw new CityAccessError(409, 'Ο έλεγχος ΑΦΜ έληξε ή δεν συμφωνεί με το μητρώο. Κάνε νέο έλεγχο.');
  return saved;
}
export async function saveVat(db: PoolClient, org: string, user: string, id: string, lookup: RegistryLookup) {
  const { identity, result, source } = lookup;
  await db.query(
    `INSERT INTO city_crm.client_billing_profiles
 (organization_id,client_id,vat_country,vat_number,billing_address,created_by,registry_source,registry_data)
 VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [
      org,
      id,
      identity.country === 'EL' ? 'GR' : identity.country,
      identity.vat,
      result.address || null,
      user,
      source,
      JSON.stringify(result),
    ],
  );
}

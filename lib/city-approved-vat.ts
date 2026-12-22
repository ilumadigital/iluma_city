import 'server-only';
import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { CityAccessError } from './city-tenant';
import {
  normalizeVat,
  canImportRegistry,
  registryMiss,
  type RegistryLookup,
  type VatIdentity,
} from './city-vat-fields';

export type AcceptedVat =
  RegistryLookup | { source: 'manual'; identity: VatIdentity; address: string | null };

export const vatKey = (identity: VatIdentity) =>
  createHash('sha256')
    .update(identity.country + ':' + identity.vat)
    .digest('hex');

export async function vatClient(db: PoolClient, org: string, identity: VatIdentity) {
  await db.query("SELECT set_config('app.city_registry','on',true)");
  const { rows } = await db.query<{ id: string; name: string; archived: boolean }>(
    `SELECT c.id,c.name,c.deleted_at IS NOT NULL AS archived
     FROM city_crm.client_billing_profiles b JOIN city_crm.clients c
     ON c.organization_id=b.organization_id AND c.id=b.client_id
     WHERE b.organization_id=$1 AND b.vat_country=$2 AND b.vat_number=$3`,
    [org, identity.country === 'EL' ? 'GR' : identity.country, identity.vat],
  );
  return rows[0] ?? null;
}

export async function approvedVat(db: PoolClient, org: string, value: unknown): Promise<AcceptedVat> {
  const input = value as Record<string, unknown> | null;
  const requested = normalizeVat(input?.country, input?.vat);
  if (!input || !requested) throw new CityAccessError(400, 'Συμπλήρωσε το ΑΦΜ.');
  await db.query(
    "SELECT set_config('app.city_registry','on',true),pg_advisory_xact_lock(hashtextextended($1,0))",
    [org],
  );
  if (input.source === 'manual') {
    const address = input.address ?? '';
    if (typeof address !== 'string' || address.length > 300)
      throw new CityAccessError(400, 'Έλεγξε τη διεύθυνση τιμολόγησης.');
    // Both misses must still belong to this exact organization and VAT at save time.
    const { rows } = await db.query<{ provider: string; result: RegistryLookup | null }>(
      `SELECT provider,result FROM city_crm.client_vat_checks
       WHERE organization_id=$1 AND subject_key=$2 AND requested_at>now()-interval '24 hours'
       AND provider IN ('gemi','vies') FOR SHARE`,
      [org, vatKey(requested)],
    );
    if (
      requested.country !== 'EL' ||
      rows.length !== 2 ||
      !rows.every(
        ({ provider, result }) =>
          result?.identity?.country === requested.country &&
          result.identity.vat === requested.vat &&
          result.source === provider &&
          result.result &&
          registryMiss(result),
      )
    )
      throw new CityAccessError(409, 'Κάνε νέο έλεγχο του ίδιου ΑΦΜ σε ΓΕΜΗ και VIES.');
    return { source: 'manual', identity: requested, address: address.trim() || null };
  }
  if (
    typeof input.approvalId !== 'string' ||
    !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(input.approvalId)
  )
    throw new CityAccessError(400, 'Χρειάζεται επιβεβαιωμένο ΑΦΜ.');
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
export async function saveVat(db: PoolClient, org: string, user: string, id: string, lookup: AcceptedVat) {
  const { identity, source } = lookup;
  await db.query(
    `INSERT INTO city_crm.client_billing_profiles
 (organization_id,client_id,vat_country,vat_number,billing_address,created_by,registry_source,registry_data)
 VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [
      org,
      id,
      identity.country === 'EL' ? 'GR' : identity.country,
      identity.vat,
      source === 'manual' ? lookup.address : lookup.result.address || null,
      user,
      source,
      source === 'manual' ? null : JSON.stringify(lookup.result),
    ],
  );
}

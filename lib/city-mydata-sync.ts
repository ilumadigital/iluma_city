import 'server-only';
import type { PoolClient } from 'pg';
import { randomUUID } from 'node:crypto';
import { CityAccessError, withCityTenant } from './city-tenant';
import { decryptMydataCredentials } from './city-settings-crypto';
import { fetchMydataPage } from './city-mydata';
import {
  collectMydataPages,
  mergeMydataPeriod,
  billingVatKey,
  uniqueBillingClients,
  isIssuedBy,
  type BillingClient,
  type MydataSource,
} from '@/lib/mydata-client-matches';
import type { MydataInvoice } from './mydata-parser';

export const syncAvailable = () =>
  process.env.CITY_MYDATA_READ_ENABLED === 'true' && process.env.CITY_MYDATA_SYNC_ENABLED === 'true';

export async function syncStatus(db: PoolClient, org: string) {
  const {
    rows: [plan],
  } = await db.query(
    'SELECT enabled,next_run,attempt_at,lease_until>now() AS running,outcome,version FROM city_crm.mydata_schedule WHERE organization_id=$1',
    [org],
  );
  const {
    rows: [snapshot],
  } = await db.query(
    `SELECT s.captured_at,s.starts_on::text,s.ends_on::text,s.documents
 FROM city_crm.mydata_snapshot s JOIN city_crm.integration_credentials c
 ON c.organization_id=s.organization_id AND c.provider='mydata' AND c.updated_at=s.credentials_at WHERE s.organization_id=$1`,
    [org],
  );
  if (snapshot) {
    const clients = await db.query<BillingClient>(
      `SELECT c.id,c.name,b.vat_country,b.vat_number FROM city_crm.client_billing_profiles b
   JOIN city_crm.clients c ON c.organization_id=b.organization_id AND c.id=b.client_id AND c.deleted_at IS NULL
   WHERE b.organization_id=$1 AND b.vat_country IS NOT NULL AND b.vat_number IS NOT NULL`,
      [org],
    );
    const unique = uniqueBillingClients(clients.rows);
    const known = new Set(clients.rows.map((c) => billingVatKey(c.vat_country, c.vat_number)));
    snapshot.documents = snapshot.documents.map((d: MydataInvoice) => {
      const key = billingVatKey(d.counterpart_country || '', d.counterpart_vat || '');
      const client = unique.get(key);
      return { ...d, clientId: client?.id, clientName: client?.name, ambiguous: !client && known.has(key) };
    });
  }
  return {
    available: syncAvailable(),
    worker:
      process.env.CITY_FINANCIAL_AUTOMATION_ORG === org && !!process.env.CITY_FINANCIAL_AUTOMATION_ACTOR,
    plan: plan || null,
    snapshot: snapshot || null,
  };
}

export async function scheduleSync(
  db: PoolClient,
  org: string,
  actor: string,
  enabled: boolean,
  version: number,
) {
  if (enabled) {
    const c = await db.query(
      "SELECT encrypted_payload FROM city_crm.integration_credentials WHERE organization_id=$1 AND provider='mydata'",
      [org],
    );
    if (!c.rowCount || !decryptMydataCredentials(org, c.rows[0].encrypted_payload).issuerVat)
      throw new CityAccessError(409, 'Συμπλήρωσε κλειδιά myDATA και ΑΦΜ εκδότη.');
  }
  const result =
    version === 0
      ? await db.query(
          'INSERT INTO city_crm.mydata_schedule(organization_id,authorized_by,enabled) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
          [org, actor, enabled],
        )
      : await db.query(
          `UPDATE city_crm.mydata_schedule SET authorized_by=$2,enabled=$3,next_run=now(),version=version+1,lease=NULL,lease_until=NULL
 WHERE organization_id=$1 AND version=$4`,
          [org, actor, enabled, version],
        );
  if (!result.rowCount) throw new CityAccessError(409, 'Το πρόγραμμα άλλαξε. Κάνε ανανέωση.');
}

export async function claimSync(db: PoolClient, org: string, actor: string) {
  const lease = randomUUID();
  const result = await db.query(
    `UPDATE city_crm.mydata_schedule SET lease=$3,lease_until=now()+interval '2 minutes',attempt_at=now()
 WHERE organization_id=$1 AND authorized_by=$2 AND enabled AND next_run<=now() AND (lease_until IS NULL OR lease_until<now())
 RETURNING (now() AT TIME ZONE 'Europe/Athens')::date::text AS finish,
 ((now() AT TIME ZONE 'Europe/Athens')::date-30)::text AS start`,
    [org, actor, lease],
  );
  if (!result.rowCount) return null;
  const {
    rows: [config],
  } = await db.query(
    "SELECT encrypted_payload,updated_at::text AS revision FROM city_crm.integration_credentials WHERE organization_id=$1 AND provider='mydata'",
    [org],
  );
  return {
    org,
    actor,
    lease,
    start: String(result.rows[0].start),
    finish: String(result.rows[0].finish),
    encrypted: String(config?.encrypted_payload || ''),
    revision: String(config?.revision || ''),
  };
}
type Job = NonNullable<Awaited<ReturnType<typeof claimSync>>>;
type Result =
  { outcome: 'failed' | 'partial' | 'configuration' } | { outcome: 'complete'; documents: MydataInvoice[] };
export async function syncDownload(job: Job, read = fetchMydataPage): Promise<Result> {
  let credentials: ReturnType<typeof decryptMydataCredentials>;
  try {
    credentials = decryptMydataCredentials(job.org, job.encrypted);
  } catch {
    return { outcome: 'configuration' };
  }
  const issuer = credentials.issuerVat;
  if (!issuer) return { outcome: 'configuration' };
  const deadline = Date.now() + 18000;
  async function batch(source: MydataSource) {
    const args = {
      mark: '0',
      dateFrom: job.start.split('-').reverse().join('/'),
      dateTo: job.finish.split('-').reverse().join('/'),
      source,
      deadline,
    };
    const page = await read(args, credentials);
    return collectMydataPages(
      page,
      (continuation) => read({ ...args, continuation }, credentials),
      deadline,
      { pageLimit: 12, keepPartial: true },
    );
  }
  try {
    const [transmitted, received] = await Promise.all([batch('transmitted'), batch('received')]);
    if (
      [transmitted, received].some(
        (b) => !b.complete || b.excludedMalformed || b.unreadableCredits || b.unreadableInvoices,
      )
    )
      return { outcome: 'partial' };
    const docs = mergeMydataPeriod({ transmitted, received }, job.start, job.finish).filter((d) =>
      isIssuedBy(d, issuer),
    );
    if (docs.length > 5000) return { outcome: 'partial' };
    return { outcome: 'complete', documents: docs };
  } catch {
    return { outcome: 'failed' };
  }
}

export async function finishSync(db: PoolClient, job: Job, result: Result) {
  const updated = await db.query(
    `UPDATE city_crm.mydata_schedule SET lease=NULL,lease_until=NULL,outcome=$3,
 next_run=now()+CASE WHEN $3='complete' THEN interval '6 hours' ELSE interval '30 minutes' END
 WHERE organization_id=$1 AND lease=$2 AND enabled AND lease_until>now()`,
    [job.org, job.lease, result.outcome],
  );
  if (!updated.rowCount) return false;
  if (result.outcome === 'complete') {
    const inserted = await db.query(
      `INSERT INTO city_crm.mydata_snapshot(organization_id,credentials_at,starts_on,ends_on,documents)
  SELECT $1::uuid,updated_at,$3::date,$4::date,$5::jsonb FROM city_crm.integration_credentials WHERE organization_id=$1
  AND provider='mydata' AND updated_at=$2::timestamptz
  ON CONFLICT(organization_id) DO UPDATE SET captured_at=now(),starts_on=excluded.starts_on,ends_on=excluded.ends_on,
  documents=excluded.documents,credentials_at=excluded.credentials_at`,
      [job.org, job.revision, job.start, job.finish, JSON.stringify(result.documents)],
    );
    if (!inserted.rowCount)
      await db.query(
        "UPDATE city_crm.mydata_schedule SET outcome='configuration',next_run=now()+interval '30 minutes' WHERE organization_id=$1",
        [job.org],
      );
  }
  return true;
}

export async function runSync(worker: string, org: string) {
  if (!syncAvailable()) return;
  const actor = await withCityTenant(
    worker,
    org,
    'finance',
    async (db) =>
      (
        await db.query(
          `SELECT authorized_by FROM city_crm.mydata_schedule
 WHERE organization_id=$1 AND enabled AND next_run<=now() AND (lease_until IS NULL OR lease_until<now())`,
          [org],
        )
      ).rows[0]?.authorized_by,
  );
  if (!actor) return;
  const job = await withCityTenant(actor, org, 'finance', async (db, id, role) =>
    role === 'finance' ? null : claimSync(db, id, actor),
  );
  if (!job) return;
  const result = await syncDownload(job);
  await withCityTenant(actor, org, 'finance', (db) => finishSync(db, job, result));
}

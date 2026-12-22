import 'server-only';
import type { PoolClient } from 'pg';

import { randomUUID } from 'node:crypto';
import { CityAccessError, withCityTenant } from './city-tenant';
import { decryptMydataCredentials } from './city-settings-crypto';
import { localArchive, refreshArchive, type Issue } from './city-mydata-archive';
import { uniqueBillingClients,billingVatKey,isIssuedBy,type BillingClient,type MydataSource } from '@/lib/mydata-client-matches';
import type { MydataInvoice } from './mydata-parser';

export const syncAvailable = () =>
  process.env.CITY_MYDATA_READ_ENABLED === 'true' && process.env.CITY_MYDATA_SYNC_ENABLED === 'true';

export async function syncStatus(db: PoolClient, org: string) {
  const {
    rows: [plan],
  } = await db.query(
    'SELECT enabled,next_run,attempt_at,lease_until>now() AS running,outcome,last_issue,issue_source,version FROM city_crm.mydata_schedule WHERE organization_id=$1',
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
  | { outcome: 'failed' | 'partial' | 'configuration'; issue: Issue; source?: MydataSource }
  | { outcome: 'complete'; documents: MydataInvoice[] };

export async function finishSync(db: PoolClient, job: Job, result: Result, next?:Date, captured?:Date) {
  const updated = await db.query(
    `UPDATE city_crm.mydata_schedule SET lease=NULL,lease_until=NULL,outcome=$3,last_issue=$4,issue_source=$5,
 next_run=coalesce($6::timestamptz,now()+interval '30 minutes')
 WHERE organization_id=$1 AND lease=$2 AND enabled AND lease_until>now()`,
    [job.org, job.lease, result.outcome, result.outcome === 'complete' ? null : result.issue,
      result.outcome === 'complete' ? null : result.source ?? null,next??null],
  );
  if (!updated.rowCount) return false;
  if (result.outcome === 'complete') {
    const inserted = await db.query(
      `INSERT INTO city_crm.mydata_snapshot(organization_id,credentials_at,starts_on,ends_on,documents,captured_at)
  SELECT $1::uuid,updated_at,$3::date,$4::date,$5::jsonb,coalesce($6::timestamptz,now()) FROM city_crm.integration_credentials WHERE organization_id=$1
  AND provider='mydata' AND updated_at=$2::timestamptz
  ON CONFLICT(organization_id) DO UPDATE SET captured_at=excluded.captured_at,starts_on=excluded.starts_on,ends_on=excluded.ends_on,
  documents=excluded.documents,credentials_at=excluded.credentials_at`,
      [job.org, job.revision, job.start, job.finish, JSON.stringify(result.documents),captured??null],
    );
    if (!inserted.rowCount)
      await db.query(
        "UPDATE city_crm.mydata_schedule SET outcome='configuration',last_issue='credentials_changed',issue_source=NULL,next_run=now()+interval '30 minutes' WHERE organization_id=$1",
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
  let issuer:string|undefined;
  try {issuer=decryptMydataCredentials(org,job.encrypted).issuerVat} catch { /* configuration below */ }
  if(!issuer||!job.revision){
    await withCityTenant(actor,org,'finance',db=>finishSync(db,job,{outcome:'configuration',issue:'credentials'}));
    return;
  }
  await refreshArchive(job);
  await withCityTenant(actor,org,'finance',async db=>{
    const local=await localArchive(db,job,{from:job.start,to:job.finish});
    if(local.running){
      await db.query(`UPDATE city_crm.mydata_schedule SET lease=NULL,lease_until=NULL,
        next_run=now()+interval '1 minute' WHERE organization_id=$1 AND lease=$2`,[org,job.lease]);
      return;
    }
    const result:Result=local.issue||!local.complete
      ? {outcome:'partial',issue:local.issue??'read_error',source:local.source}
      : {outcome:'complete',documents:local.documents.filter(d=>isIssuedBy(d,issuer!))};
    await finishSync(db,job,result,local.next??undefined,local.captured??undefined);
  });
}

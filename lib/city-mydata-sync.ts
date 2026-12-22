import 'server-only';
import type { PoolClient } from 'pg';
import { recentTransmission } from './city-live-fields';
import { randomUUID } from 'node:crypto';
import { CityAccessError, withCityTenant } from './city-tenant';
import { decryptMydataCredentials } from './city-settings-crypto';
import { MydataReadError } from '@/lib/mydata-read-errors';
import { fetchMydataPage } from './city-mydata';
import {
  collectMydataPages,
  crossSourceConflicts,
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
type Issue = 'credentials' | 'cursor_repeat' | 'page_limit' | 'deadline' | 'page_error' |
  'unreadable' | 'conflict' | 'document_limit' | 'access' | 'rate_limit' | 'upstream' |
  'network' | 'response' | 'read_error';
type Result =
  | { outcome: 'failed' | 'partial' | 'configuration'; issue: Issue; source?: MydataSource }
  | { outcome: 'complete'; documents: MydataInvoice[] };

function readIssue(e: unknown): Issue {
  if (!(e instanceof MydataReadError)) return 'read_error';
  switch (e.code) {
    case 'AADE_AUTH_REJECTED': return 'access';
    case 'AADE_RATE_LIMITED': return 'rate_limit';
    case 'AADE_TIMEOUT': return 'deadline';
    case 'AADE_NETWORK_UNAVAILABLE': return 'network';
    case 'AADE_SERVICE_UNAVAILABLE': return 'upstream';
    default: return 'response';
  }
}
export async function syncDownload(job: Job, read = fetchMydataPage, onSent?: (dates:string[])=>void): Promise<Result> {
  let credentials: ReturnType<typeof decryptMydataCredentials>;
  try {
    credentials = decryptMydataCredentials(job.org, job.encrypted);
  } catch {
    return { outcome: 'configuration', issue: 'credentials' };
  }
  const issuer = credentials.issuerVat;
  if (!issuer) return { outcome: 'configuration', issue: 'credentials' };
  const deadline = Date.now() + 35_000;
  async function batch(source: MydataSource) {
    const args = {
      organization: job.org,
      mark: '0',
      dateFrom: job.start.split('-').reverse().join('/'),
      dateTo: job.finish.split('-').reverse().join('/'),
      source,
      deadline,
    };
    const page = await read(args, credentials);
    let continuationError: Issue | undefined;
    const records = await collectMydataPages(
      page,
      async (continuation) => {
        try {
          return await read({ ...args, continuation }, credentials);
        } catch (e) {
          continuationError = readIssue(e);
          throw e;
        }
      },
      deadline,
      { pageLimit: 12, keepPartial: true },
    );
    return { ...records, continuationError };
  }
  const [sent, incoming] = await Promise.allSettled([batch('transmitted'), batch('received')]);
  if (sent.status === 'rejected') return { outcome: 'failed', source: 'transmitted', issue: readIssue(sent.reason) };
  // A failure in the received stream must not hide verified outgoing documents.
  const sentBatch=sent.value;
  if(onSent && sentBatch.complete && !sentBatch.conflicting && sentBatch.excludedMalformed===sentBatch.identical &&
     !sentBatch.unreadableCredits && !sentBatch.unreadableInvoices){
    onSent(mergeMydataPeriod({transmitted:sentBatch},job.start,job.finish)
     .filter(d=>isIssuedBy(d,issuer)&&recentTransmission(d,job.finish)).map(d=>d.issue_date).sort());
  }
  if (incoming.status === 'rejected') return { outcome: 'failed', source: 'received', issue: readIssue(incoming.reason) };
  const transmitted = sent.value, received = incoming.value;
  for (const [source, b] of [['transmitted', transmitted], ['received', received]] as const) {
    if (!b.complete)
      return { outcome: 'partial', source, issue: b.continuationError ?? b.stop ?? 'page_error' };
    if (b.conflicting) return { outcome: 'partial', source, issue: 'conflict' };
    if (b.excludedMalformed !== b.identical || b.unreadableCredits || b.unreadableInvoices)
      return { outcome: 'partial', source, issue: 'unreadable' };
  }
  if (crossSourceConflicts(transmitted.invoices, received.invoices))
    return { outcome: 'partial', issue: 'conflict' };
  const docs = mergeMydataPeriod({ transmitted, received }, job.start, job.finish).filter((d) =>
    isIssuedBy(d, issuer),
  );
  if (docs.length > 5000) return { outcome: 'partial', issue: 'document_limit' };
  return { outcome: 'complete', documents: docs };
}

export async function finishSync(db: PoolClient, job: Job, result: Result) {
  const updated = await db.query(
    `UPDATE city_crm.mydata_schedule SET lease=NULL,lease_until=NULL,outcome=$3,last_issue=$4,issue_source=$5,
 next_run=now()+CASE WHEN $3='complete' THEN interval '6 hours' ELSE interval '30 minutes' END
 WHERE organization_id=$1 AND lease=$2 AND enabled AND lease_until>now()`,
    [job.org, job.lease, result.outcome, result.outcome === 'complete' ? null : result.issue,
      result.outcome === 'complete' ? null : result.source ?? null],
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
  const started=new Date();
  let dates:string[]|undefined;
  const result = await syncDownload(job,fetchMydataPage,values=>{dates=values});
  await withCityTenant(actor, org, 'finance', async db=>{
    const current=await finishSync(db,job,result);
    if(!current||result.outcome==='complete'||!dates)return;
    await db.query(`INSERT INTO city_crm.recent_transmissions(organization_id,credentials_at,captured_at,dates)
       SELECT organization_id,updated_at,$3,$4 FROM city_crm.integration_credentials
       WHERE organization_id=$1 AND provider='mydata' AND updated_at=$2::timestamptz
       ON CONFLICT(organization_id) DO UPDATE SET credentials_at=excluded.credentials_at,
       captured_at=excluded.captured_at,dates=excluded.dates WHERE recent_transmissions.captured_at<excluded.captured_at`,
       [org,job.revision,started,JSON.stringify(dates)]);
  });
}

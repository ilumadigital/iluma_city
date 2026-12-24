import 'server-only';
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { CityAccessError, withCityTenant } from './city-tenant';
import { fetchMydataPage } from './city-mydata';
import { decryptMydataCredentials } from './city-settings-crypto';
import { MydataReadError } from '@/lib/mydata-read-errors';
import { collectMydataPages, crossSourceConflicts, mergeMydataPeriod, isIssuedBy, isBillableInvoice,
  type MydataSource, type PeriodInvoice } from '@/lib/mydata-client-matches';
import type { MydataPage } from './mydata-parser';
import { athensDay, recentTransmission } from './city-live-fields';

export type ArchiveKey = { org:string; actor:string; encrypted:string; revision:string };
type Transaction = <T>(fn:(db:PoolClient)=>Promise<T>)=>Promise<T>;
const transaction = (key:ArchiveKey):Transaction => fn=>withCityTenant(key.actor,key.org,'finance',async (db,_,role)=>{
  if(role==='finance') throw new CityAccessError(403,'Απαιτείται πρόσβαση διαχειριστή.');
  return fn(db);
});
const sources=['transmitted','received'] as const;
type Pending=Record<MydataSource, MydataPage[]>;
type Lease={sent_mark:string;received_mark:string;pending:Pending};
export type Issue = 'credentials' | 'cursor_repeat' | 'page_limit' | 'deadline' | 'page_error' |
  'unreadable' | 'conflict' | 'document_limit' | 'access' | 'rate_limit' | 'upstream' |
  'network' | 'response' | 'read_error';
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

type Failure={outcome:'failed'|'partial'|'configuration';issue:Issue;source?:MydataSource;retryMs?:number};
type Delta={outcome:'complete'; documents:PeriodInvoice[]; cancellations:Map<string,string>; marks:Record<MydataSource,string>};

// No filter, customer, date range or browser session participates in the upstream request.
// Progress is durable even if a limit is reached while reading the other stream.
export async function downloadChanges(key:ArchiveKey, read=fetchMydataPage, state:Lease={
  sent_mark:'0',received_mark:'0',pending:{transmitted:[],received:[]}
}, checkpoint?: (source:MydataSource,page:MydataPage)=>Promise<void>):Promise<Failure|Delta>{
  let credentials;
  try {credentials=decryptMydataCredentials(key.org,key.encrypted)}
  catch {return {outcome:'configuration',issue:'credentials'}}
  const marks={transmitted:state.sent_mark,received:state.received_mark};
  const batches:Partial<Record<MydataSource,Awaited<ReturnType<typeof collectMydataPages>>>>={};
  const deadline=Date.now()+32_000;
  let remaining=12;
  for(const source of sources){
    const pages=state.pending[source];
    const cursorId=(c:MydataPage['continuation'])=>JSON.stringify([c?.nextPartitionKey,c?.nextRowKey]);
    const seen=new Set(pages.map(page=>cursorId(page.continuation)));
    let continuation=pages.at(-1)?.continuation;
    while(!pages.length || continuation){
      if(!remaining--) return {outcome:'partial',issue:'page_limit',source};
      if(Date.now()>=deadline) return {outcome:'partial',issue:'deadline',source};
      let page:MydataPage;
      try{
        page=await read({organization:key.org,source,mark:marks[source],deadline,
          ...(continuation?{continuation}:{})},credentials);
      }catch(error){
        const retryMs=error instanceof MydataReadError?error.retryAfterMs:undefined;
        return {outcome:pages.length?'partial':'failed',issue:readIssue(error),source,...(retryMs?{retryMs}:{})};
      }
      if(page.continuation && seen.has(cursorId(page.continuation)))
        return {outcome:'partial',issue:'cursor_repeat',source};
      seen.add(cursorId(page.continuation));
      pages.push(page);
      await checkpoint?.(source,page);
      continuation=page.continuation;
    }
    let i=1;
    const batch=await collectMydataPages(pages[0],async()=>pages[i++],Infinity,{pageLimit:pages.length,keepPartial:false});
    if(batch.conflicting) return {outcome:'partial',issue:'conflict',source};
    if(batch.unreadableCredits || batch.excludedMalformed!==batch.identical+batch.unreadableInvoices)
      return {outcome:'partial',issue:'unreadable',source};
    batches[source]=batch;
    for(const mark of [...batch.invoices.map(row=>row.mark),...batch.cancellations.values()])
      if(BigInt(mark)>BigInt(marks[source])) marks[source]=mark;
  }
  const sent=batches.transmitted!,received=batches.received!;
  if(sent.unreadableInvoices||received.unreadableInvoices)
    return {outcome:'partial',issue:'unreadable',source:sent.unreadableInvoices?'transmitted':'received'};
  if(crossSourceConflicts(sent.invoices,received.invoices)) return {outcome:'partial',issue:'conflict'};
  return {outcome:'complete',marks,documents:mergeMydataPeriod(batches,'0001-01-01','9999-12-31'),
    cancellations:new Map([...sent.cancellations,...received.cancellations])};
}

async function publish(db:PoolClient,key:ArchiveKey,delta:Delta){
  // Never infer deletion from a missing MARK. Cancellations may arrive on a later page or before the invoice.
  const values=[key.org,key.revision];
  if(delta.documents.length){
    // Compare with the last published records before the upsert. The surrounding
    // savepoint discards events on conflict; the initial archive is a silent baseline.
    const issuer=decryptMydataCredentials(key.org,key.encrypted).issuerVat;
    const marks=issuer ? delta.documents.filter(d=>d.source==='transmitted' && isIssuedBy(d,issuer)
      && isBillableInvoice(d) && !delta.cancellations.has(d.mark)).map(d=>d.mark) : [];
    if(marks.length) await db.query(`INSERT INTO city_crm.income_push_events(organization_id,credentials_at,mark)
      SELECT a.organization_id,a.credentials_at,m.mark FROM city_crm.mydata_archive a
      CROSS JOIN unnest($3::text[]) m(mark)
      WHERE a.organization_id=$1 AND a.credentials_at=$2 AND a.captured_at IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM city_crm.mydata_records r
        WHERE r.organization_id=$1 AND r.credentials_at=$2 AND r.mark=m.mark)
      ON CONFLICT DO NOTHING`,[...values,marks]);
    const saved=await db.query(`INSERT INTO city_crm.mydata_records AS r(organization_id,credentials_at,mark,issued,document)
      SELECT $1,$2,d->>'mark',d->>'issue_date',d-'cancelled_by_mark' FROM jsonb_array_elements($3::jsonb) d
      ON CONFLICT(organization_id,credentials_at,mark) DO UPDATE SET
       issued=excluded.issued,document=CASE WHEN r.document->>'source'='transmitted' THEN r.document ELSE excluded.document END
      WHERE r.document IS NULL OR r.document-'source'=excluded.document-'source'`,
      [...values,JSON.stringify(delta.documents)]);
    if(saved.rowCount!==delta.documents.length) return false;
  }
  if(delta.cancellations.size)
    await db.query(`INSERT INTO city_crm.mydata_records(organization_id,credentials_at,mark,cancellation)
      SELECT $1,$2,key,value FROM jsonb_each_text($3::jsonb)
      ON CONFLICT(organization_id,credentials_at,mark) DO UPDATE SET cancellation=excluded.cancellation`,
      [...values,JSON.stringify(Object.fromEntries(delta.cancellations))]);
  return true;
}

const currentCredentials=`EXISTS(SELECT 1 FROM city_crm.integration_credentials c
  WHERE c.organization_id=$1 AND c.provider='mydata' AND c.updated_at=$2::timestamptz)`;

// The lease is committed before I/O. Only short local transactions use the CRM pool.
export async function refreshArchive(key:ArchiveKey, read=fetchMydataPage, run=transaction(key)){
  const lease=randomUUID();
  const values=[key.org,key.revision,lease];
  const state=await run(async db=>{
    const {rows}=await db.query<Lease>(`INSERT INTO city_crm.mydata_archive AS a
      (organization_id,credentials_at,lease,lease_until)
      SELECT $1,$2,$3,now()+interval '90 seconds' WHERE ${currentCredentials}
      ON CONFLICT(organization_id,credentials_at) DO UPDATE SET lease=$3,lease_until=excluded.lease_until,
         pending=CASE WHEN a.issue='unreadable' THEN excluded.pending ELSE a.pending END
      WHERE a.next_attempt<=now() AND (a.lease IS NULL OR a.lease_until<=now())
      RETURNING sent_mark::text,received_mark::text,pending`,values);
    return rows[0];
  });
  if(!state) return;
  const guard=`organization_id=$1 AND credentials_at=$2 AND lease=$3 AND lease_until>now() AND ${currentCredentials}`;
  let result=await downloadChanges(key,read,state,async(source,page)=>{
    await run(async db=>{
      const saved=await db.query(`UPDATE city_crm.mydata_archive SET
        pending=jsonb_set(pending,ARRAY[$4::text],(pending->$4::text)||$5::jsonb)
        WHERE ${guard}`,[...values,source,JSON.stringify([page])]);
      if(!saved.rowCount) throw new CityAccessError(409,'Η σύνδεση myDATA άλλαξε.');
    });
  });
  await run(async db=>{
    if(!(await db.query(`SELECT 1 FROM city_crm.mydata_archive WHERE ${guard} FOR UPDATE`,values)).rowCount) return;
    if(result.outcome==='complete'){
      await db.query('SAVEPOINT publish_mydata');
      if(await publish(db,key,result)){
        await db.query(`UPDATE city_crm.mydata_archive SET captured_at=now(),next_attempt=now()+interval '30 minutes',
          sent_mark=$4,received_mark=$5,lease=NULL,lease_until=NULL,pending=DEFAULT,issue=NULL,issue_source=NULL,failures=0
          WHERE organization_id=$1 AND credentials_at=$2 AND lease=$3`,[...values,result.marks.transmitted,result.marks.received]);
        const issuer=decryptMydataCredentials(key.org,key.encrypted).issuerVat;
        if(issuer){
          const today=athensDay(new Date());
          const from=athensDay(new Date(Date.now()-7*86400000));
          const current=await localArchive(db,key,{from,to:today});
          const dates=current.documents.filter(d=>isIssuedBy(d,issuer)&&recentTransmission(d,today)).map(d=>d.issue_date);
          await db.query(`INSERT INTO city_crm.recent_transmissions(organization_id,credentials_at,captured_at,dates)
            VALUES($1,$2,now(),$3::jsonb) ON CONFLICT(organization_id) DO UPDATE SET
            credentials_at=excluded.credentials_at,captured_at=excluded.captured_at,dates=excluded.dates`,
            [key.org,key.revision,JSON.stringify(dates)]);
        }
        return;
      }
      await db.query('ROLLBACK TO SAVEPOINT publish_mydata');
      result={outcome:'partial',issue:'conflict'};
    }
    // A broken cursor or malformed batch must be replayed from the last published MARK.
    const reset=['cursor_repeat','conflict','response'].includes(result.issue);
    await db.query(`UPDATE city_crm.mydata_archive SET lease=NULL,lease_until=NULL,issue=$4,issue_source=$5,
      pending=CASE WHEN $6 THEN '{"transmitted":[],"received":[]}'::jsonb ELSE pending END,
      next_attempt=now()+greatest(interval '30 minutes' * CASE WHEN $4='rate_limit' THEN (1<<least(failures,3)) ELSE 1 END,
         $7::double precision * interval '1 millisecond'),
      failures=CASE WHEN $4='rate_limit' THEN failures+1 ELSE 0 END
      WHERE organization_id=$1 AND credentials_at=$2 AND lease=$3`,
      [...values,result.issue,result.source??null,reset,result.retryMs??0]);
  });
}

type Filter={from:string;to:string;vat?:string;laterCredits?:boolean;reviewCredits?:boolean};
type State={captured_at:Date|null;next_attempt:Date;running:boolean;due:boolean;issue:Issue|null;issue_source:MydataSource|null};
export async function localArchive(db:PoolClient,key:ArchiveKey,filter:Filter){
  const values=[key.org,key.revision];
  const {rows:[state]}=await db.query<State>(`SELECT captured_at,next_attempt,issue,issue_source,
    coalesce(lease_until>now(),false) AS running,next_attempt<=now() AS due
    FROM city_crm.mydata_archive WHERE organization_id=$1 AND credentials_at=$2 AND ${currentCredentials} FOR SHARE`,values);
  const local={running:state?.running??false,due:state?.due??true,issue:state?.issue??null,
    source:state?.issue_source??undefined,next:state?.next_attempt??null};
  if(state?.captured_at){
    const {rows}=await db.query<{document:PeriodInvoice}>(`SELECT document || jsonb_build_object('cancelled_by_mark',cancellation) AS document
      FROM city_crm.mydata_records WHERE organization_id=$1 AND credentials_at=$2 AND issued>=$3
      AND (issued<=$4 OR ($5 AND document->>'invoice_type'='5.1'))
      AND ($6::text IS NULL OR document->>'counterpart_vat'=$6 OR ($7::boolean AND document->>'invoice_type'='5.1'))
      ORDER BY issued,length(mark),mark`,[...values,filter.from,filter.to,!!filter.laterCredits,filter.vat??null,!!filter.reviewCredits]);
    return {...local,complete:true,verified:true,captured:state.captured_at,documents:rows.map(r=>r.document)};
  }
  // Existing installations already have a fully verified 31-day issuer snapshot.
  // Never claim that it covers older transactions or the expenses stream.
  const {rows:[legacy]}=await db.query<{captured_at:Date;starts_on:string;documents:PeriodInvoice[]}>(`
    SELECT captured_at,starts_on::text,documents FROM city_crm.mydata_snapshot
    WHERE organization_id=$1 AND credentials_at=$2 AND ${currentCredentials}`,values);
  let docs=legacy?.documents??[];
  let verified=!!legacy;
  if(!legacy&&state&&!state.running){
    // On a cold start, display downloaded pages even before both streams finish.
    // Never use them for balances if more credits or cancellations may still be missing.
    const {rows:[row]}=await db.query<{pending:Pending}>(`SELECT pending FROM city_crm.mydata_archive
      WHERE organization_id=$1 AND credentials_at=$2 AND ${currentCredentials}`,values);
    if(row){
      const batches:Partial<Record<MydataSource,Awaited<ReturnType<typeof collectMydataPages>>>>={};
      for(const source of sources){
        const pages=row.pending[source];
        if(!pages.length)continue;
        let i=1;
        batches[source]=await collectMydataPages(pages[0],async()=>pages[i++],Infinity,{pageLimit:pages.length,keepPartial:true});
      }
      docs=mergeMydataPeriod(batches,filter.from,'9999-12-31');
      verified=sources.every(source=>{
        const batch=batches[source];
        return batch?.complete && !batch.conflicting && !batch.unreadableCredits &&
          batch.excludedMalformed===batch.identical+batch.unreadableInvoices;
      }) && !crossSourceConflicts(batches.transmitted!.invoices,batches.received!.invoices);
    }
  }
  return {...local,complete:false,verified,captured:legacy?.captured_at??null,
    documents:docs.filter(d=>d.issue_date>=filter.from && (d.issue_date<=filter.to ||
      (filter.laterCredits&&d.invoice_type==='5.1')) && (!filter.vat||d.counterpart_vat===filter.vat||(filter.reviewCredits&&d.invoice_type==='5.1')))};
}

export async function readArchive(key:ArchiveKey,filter:Filter,defer:(task:()=>Promise<void>)=>void){
  const run=transaction(key);
  const load=()=>run(db=>localArchive(db,key,filter));
  const local=await load();
  if(!local.due||local.running) return local;
  if(local.captured||local.documents.length){
    defer(async()=>{try{await refreshArchive(key)}catch{console.warn('CITY_MYDATA_REFRESH_FAILED')}});
    return {...local,running:true};
  }
  await refreshArchive(key);
  return load();
}

export function archiveInfo(data:Awaited<ReturnType<typeof localArchive>>){
  let notice='';
  if(data.running) notice='Ο συγχρονισμός βρίσκεται σε εξέλιξη.';
  else if(data.issue==='rate_limit') notice='Η ΑΑΔΕ περιόρισε προσωρινά τις νέες λήψεις.';
  else if(data.issue==='access'||data.issue==='credentials') notice='Έλεγξε τα στοιχεία σύνδεσης myDATA στις Ρυθμίσεις.';
  else if(data.issue==='page_limit'||data.issue==='deadline') notice='Η λήψη θα συνεχιστεί στον επόμενο συγχρονισμό.';
  else if(data.issue==='conflict'||data.issue==='unreadable') notice='Η νέα λήψη περιέχει ασυμφωνίες ή μη αναγνώσιμα παραστατικά.';
  else if(data.issue) notice='Η τελευταία προσπάθεια συγχρονισμού δεν ολοκληρώθηκε.';
  if(!data.complete) notice+=data.captured?' Προβάλλονται μόνο τα αποθηκευμένα παραστατικά του εκδότη.':
    ' Δεν έχει ολοκληρωθεί ακόμη η πρώτη λήψη.';
  return {captured:data.captured,next:data.running?null:data.next,notice:notice.trim()};
}

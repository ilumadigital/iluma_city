import 'server-only';
import {safeRetry} from './city-automation';
import type { PoolClient } from 'pg';
import type { FinancialCurrency } from './city-financial-fields';

type Delivery = {
  id:string; document_id:string; number:string; kind:'proforma'|'collection_receipt';
  recipient:string; schedule_key:string; next_attempt_at:string; attempts:number;
  sent_at:string|null; finished_as:'sent'|'failed'|'suppressed'|null; test:boolean;
};
export type ClientCommunications = {deliveries:Delivery[]; more:boolean};
export const clientHistoryPageSize=20;

type ClientDocument = {
  id:string; number:string; kind:'proforma'|'collection_receipt';
  issued_at:string; currency:FinancialCurrency; amount_cents:string;
};
export type ClientDocuments={documents:ClientDocument[];more:boolean};

export async function readClientDocuments(db:PoolClient,org:string,clientId:string,offset:number):Promise<ClientDocuments> {
  const {rows}=await db.query<ClientDocument>(`
    SELECT d.id,d.number,d.kind,COALESCE(p.created_at,r.issued_at) AS issued_at,
      d.snapshot->>'currency' AS currency,d.snapshot->>'amountCents' AS amount_cents
    FROM city_crm.financial_documents d
    LEFT JOIN city_crm.financial_payments p ON p.organization_id=d.organization_id AND p.id=d.payment_id
    LEFT JOIN city_crm.financial_payment_requests r ON r.organization_id=d.organization_id AND r.id=d.request_id
    WHERE d.organization_id=$1 AND d.client_id=$2
    ORDER BY issued_at DESC,d.id DESC LIMIT $3 OFFSET $4
  `,[org,clientId,clientHistoryPageSize+1,offset]);
  return {documents:rows.slice(0,clientHistoryPageSize),more:rows.length>clientHistoryPageSize};
}

export async function readFinancialMailHealth(db:PoolClient,org:string) {
  const {rows:[status]}=await db.query<{
    ready:number; scheduled:number; processing:number; failed:number;
    last_sent_at:string|null; last_test_at:string|null;
  }>(`
    SELECT count(*) FILTER (WHERE finished_as IS NULL AND (lease_until IS NULL OR lease_until<=now()) AND next_attempt_at<=now())::int AS ready,
      count(*) FILTER (WHERE finished_as IS NULL AND (lease_until IS NULL OR lease_until<=now()) AND next_attempt_at>now())::int AS scheduled,
      count(*) FILTER (WHERE finished_as IS NULL AND lease_until>now())::int AS processing,
      count(*) FILTER (WHERE finished_as='failed')::int AS failed,
      max(sent_at) FILTER (WHERE finished_as='sent' AND envelope->>'subject' NOT LIKE '[CITY TEST]%') AS last_sent_at,
      max(sent_at) FILTER (WHERE finished_as='sent' AND envelope->>'subject' LIKE '[CITY TEST]%') AS last_test_at
    FROM city_crm.financial_email_queue WHERE organization_id=$1
  `,[org]);
  return status;
}

export type FinancialMailHealth = Awaited<ReturnType<typeof readFinancialMailHealth>>;

export async function readClientCommunications(db:PoolClient,org:string,clientId:string,offset:number):Promise<ClientCommunications> {
  const {rows}=await db.query<Delivery>(`
    SELECT q.id,d.id AS document_id,d.number,d.kind,q.recipient,q.schedule_key,
      q.next_attempt_at,q.attempts,q.sent_at,q.finished_as,
      COALESCE(q.envelope->>'subject' LIKE '[CITY TEST]%',false) AS test
    FROM city_crm.financial_documents d
    JOIN city_crm.financial_email_queue q ON q.organization_id=d.organization_id AND q.document_id=d.id
    WHERE d.organization_id=$1 AND d.client_id=$2
    ORDER BY q.created_at DESC,q.id DESC LIMIT $3 OFFSET $4
  `,[org,clientId,clientHistoryPageSize+1,offset]);
  return {deliveries:rows.slice(0,clientHistoryPageSize),more:rows.length>clientHistoryPageSize};
}

// Expose only operational metadata. Never include a recipient, provider error body,
// payment URL, document snapshot or delivery envelope in this overview.
type JobRow = {
  retryable:boolean; history:{event:string;at:string;attempt:number|null}[];
  id:string; number:string; kind:'proforma'|'collection_receipt'; attempts:number;
  reminder:boolean; test:boolean; created_at:string; scheduled_on:string|null;
  state:'scheduled'|'ready'|'processing'|'sent'|'failed'|'suppressed';
  at:string|null; reason:string|null;
};
export async function readMailActivity(db:PoolClient,org:string,offset:number,onlyFailed:boolean){
 const {rows}=await db.query<JobRow>(`
  SELECT q.id,d.number,d.kind,q.attempts,COALESCE((${safeRetry}),false) AS retryable,
    COALESCE((SELECT json_agg(json_build_object('event',e.event,'at',e.at,'attempt',e.attempt) ORDER BY e.id)
    FROM city_crm.automation_events e WHERE e.organization_id=q.organization_id AND e.job_id=q.id),'[]'::json) history,q.schedule_key<>'initial' AS reminder,
    COALESCE(q.envelope->>'subject' LIKE '[CITY TEST]%',false) AS test,
    q.created_at,q.scheduled_on::text,COALESCE(q.finished_as,
      CASE WHEN q.lease_until>now() THEN 'processing'
           WHEN q.next_attempt_at<=now() THEN 'ready' ELSE 'scheduled' END) AS state,
    CASE WHEN q.finished_as IS NULL THEN q.next_attempt_at ELSE q.sent_at END AS at,
    CASE WHEN q.last_error IN ('request_closed','service_cancelled','superseded','old_cycle',
      'link_inactive','delivery_paused','portal_unconfigured','payment_reversed','retry_window_closed',
      'delivery_context_changed','collection_hold') THEN q.last_error WHEN q.last_error IS NOT NULL THEN 'delivery_error' END AS reason
  FROM city_crm.financial_email_queue q JOIN city_crm.financial_documents d
    ON d.organization_id=q.organization_id AND d.id=q.document_id
  WHERE q.organization_id=$1 AND (NOT $2::boolean OR q.finished_as='failed')
  ORDER BY q.created_at DESC,q.id DESC LIMIT 21 OFFSET $3
 `,[org,onlyFailed,offset]);
 return {items:rows.slice(0,20),more:rows.length>20};
}
export type MailActivity=Awaited<ReturnType<typeof readMailActivity>>;

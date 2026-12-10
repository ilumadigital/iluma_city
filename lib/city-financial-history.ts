import 'server-only';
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

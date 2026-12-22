import 'server-only';
import type {PoolClient} from 'pg';
import type {CityMovement} from './city-client-statement';

export async function clientTimeline(db:PoolClient,org:string,client:string){
 return (await db.query<CityMovement>(`
 SELECT p.id,p.received_on::text AS date,'city' AS kind,
 CASE WHEN p.reversed_payment_id IS NULL THEN 'payment' ELSE 'reversal' END AS category,
 (CASE WHEN p.reversed_payment_id IS NULL THEN p.amount_cents ELSE -p.amount_cents END)::text AS cents,
 p.currency,COALESCE(d.number,original.number,'—') AS label,
 COALESCE((SELECT string_agg(i.invoice_mark,', ' ORDER BY i.invoice_mark)
  FROM city_crm.financial_invoice_allocations i
  WHERE i.organization_id=p.organization_id AND i.payment_id=p.id AND i.voided_at IS NULL),'') AS mark,
 NULL::text AS due, NULL::text AS remaining
 FROM city_crm.financial_payments p
 LEFT JOIN city_crm.financial_documents d ON d.organization_id=p.organization_id AND d.payment_id=p.id
 LEFT JOIN city_crm.financial_documents original ON original.organization_id=p.organization_id AND original.payment_id=p.reversed_payment_id
 WHERE p.organization_id=$1 AND p.client_id=$2 AND NOT EXISTS (
   SELECT 1 FROM city_crm.record_deletions d WHERE d.organization_id=p.organization_id
     AND d.kind='payment' AND d.target=coalesce(p.reversed_payment_id,p.id))
 UNION ALL
 SELECT r.id,coalesce((q.issued_at AT TIME ZONE 'Europe/Athens')::date,a.agreed_on)::text,'city',
 CASE WHEN q.id IS NULL THEN 'planned' ELSE 'request' END,r.amount_cents::text,r.currency,
 concat_ws(' · ',d.number,a.title,r.label),'',r.due_on::text,
 (r.amount_cents-coalesce((SELECT sum(x.amount_cents) FROM city_crm.financial_allocations x
  WHERE x.organization_id=r.organization_id AND x.receivable_id=r.id AND NOT EXISTS
  (SELECT 1 FROM city_crm.financial_payments p WHERE p.organization_id=x.organization_id AND p.reversed_payment_id=x.payment_id)),0))::text
 FROM city_crm.financial_receivables r
 JOIN city_crm.financial_agreements a ON a.organization_id=r.organization_id AND a.id=r.agreement_id
 LEFT JOIN city_crm.financial_payment_requests q ON q.organization_id=r.organization_id AND q.receivable_id=r.id
 LEFT JOIN city_crm.financial_documents d ON d.organization_id=r.organization_id AND d.request_id=q.id
 WHERE r.organization_id=$1 AND r.client_id=$2 AND a.finalized_at IS NOT NULL
 `,[org,client])).rows;
}

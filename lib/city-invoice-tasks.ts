import 'server-only';
import type {PoolClient} from 'pg';

// The issued proforma holds the exact VAT for this installment. Round cumulative
// shares, so two partial payments always add up to the proforma to the cent.
export async function invoiceTasks(db:PoolClient,org:string) {
  return (await db.query(`
    WITH payments AS (
      SELECT p.* FROM city_crm.financial_payments p
      WHERE p.organization_id=$1 AND p.reversed_payment_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM city_crm.financial_payments v
        WHERE v.organization_id=$1 AND v.reversed_payment_id=p.id)
    ), parts AS (
      SELECT l.payment_id,l.amount_cents,r.amount_cents AS gross,
        coalesce((doc.snapshot->>'vatCents')::numeric,
          round((prior.cents+r.amount_cents)*a.vat_cents/a.total_cents)
            -round(prior.cents*a.vat_cents/a.total_cents)) AS vat,
        concat_ws(' · ',a.title,r.label,nullif(r.description,'')) AS reason,
        sum(l.amount_cents) OVER (PARTITION BY l.receivable_id
          ORDER BY p.created_at,p.id ROWS UNBOUNDED PRECEDING) AS running
      FROM payments p JOIN city_crm.financial_allocations l ON l.organization_id=$1 AND l.payment_id=p.id
      JOIN city_crm.financial_receivables r ON r.organization_id=$1 AND r.id=l.receivable_id
      JOIN city_crm.financial_agreements a ON a.organization_id=$1 AND a.id=r.agreement_id
      LEFT JOIN LATERAL (
        SELECT coalesce(sum(x.amount_cents),0) AS cents FROM city_crm.financial_receivables x
        WHERE x.organization_id=$1 AND x.agreement_id=r.agreement_id AND x.ordinal<r.ordinal
      ) prior ON true
      LEFT JOIN city_crm.financial_payment_requests rq ON rq.organization_id=$1 AND rq.receivable_id=r.id
      LEFT JOIN city_crm.financial_documents doc ON doc.organization_id=$1 AND doc.request_id=rq.id
    ), totals AS (
      SELECT payment_id,sum(amount_cents) AS allocated,string_agg(reason,' / ' ORDER BY reason) AS reason,
        CASE WHEN bool_and(vat IS NOT NULL) THEN
          sum(round(running*vat/gross)-round((running-amount_cents)*vat/gross))::text END AS vat
      FROM parts GROUP BY payment_id
    )
    SELECT e.target,e.state,c.name,c.id AS client,c.email,c.phone,c.city,b.vat_number,b.billing_address,
      p.amount_cents::text,p.currency,p.received_on::text,
      coalesce(t.reason,nullif(p.notes,''),nullif(p.reference,''),'Είσπραξη χωρίς κατανομή') AS reason,
      CASE WHEN t.allocated=p.amount_cents THEN t.vat END AS vat
    FROM city_crm.office_events e JOIN payments p ON p.id=e.target
    JOIN city_crm.clients c ON c.organization_id=$1 AND c.id=p.client_id
    LEFT JOIN city_crm.client_billing_profiles b ON b.organization_id=$1 AND b.client_id=c.id
    LEFT JOIN totals t ON t.payment_id=p.id
    WHERE e.organization_id=$1 AND e.kind='invoice' AND e.state IN ('open','progress','done') ORDER BY e.created_at DESC,e.seq DESC
  `,[org])).rows;
}

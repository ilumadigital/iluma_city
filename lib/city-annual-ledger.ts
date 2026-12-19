import 'server-only';
import type { PoolClient } from 'pg';

export type LedgerRow = {
  client_id:string; name:string; currency:string; charged:string; balance:string; future:string;
  credit:string; bank:string; nexi:string; cash:string; other:string; invoices:string;
  movements:Array<{day:string; kind:string; amount:string; label:string}>;
};

// Share the same receipt population between monthly and client totals. An invoice
// allocation points to an existing payment and must never add another cash entry.
export const receipts = `
  SELECT p.client_id,p.id,p.currency,p.received_on AS day,p.amount_cents AS amount,
    CASE WHEN p.method='bank_transfer' THEN 'bank' WHEN p.method='cash' THEN 'cash'
      WHEN EXISTS (SELECT 1 FROM city_crm.nexi_live_attempts n WHERE n.organization_id=$1
        AND p.reference='Nexi '||n.order_id||' / '||n.operation_id) THEN 'nexi' ELSE 'other' END AS kind,
    coalesce(nullif(p.reference,''),nullif(p.notes,''),'Είσπραξη') AS label
  FROM city_crm.financial_payments p
  WHERE p.organization_id=$1 AND p.reversed_payment_id IS NULL AND NOT EXISTS (
    SELECT 1 FROM city_crm.financial_payments v WHERE v.organization_id=$1 AND v.reversed_payment_id=p.id)
  UNION ALL
  SELECT client_id,id,'EUR',received_on,amount_cents,'invoices','ΜΑΡΚ '||invoice_mark
  FROM city_crm.invoice_receipts WHERE organization_id=$1 AND voided_at IS NULL`;

export async function annualLedger(db:PoolClient,org:string,year:number) {
  return (await db.query<LedgerRow>(`
    WITH dates AS (
      SELECT make_date($2,1,1) AS first_day,
        least(make_date($2,12,31),(now() AT TIME ZONE 'Europe/Athens')::date) AS last_day
    ), incoming AS (${receipts}), posted AS (
      SELECT i.* FROM incoming i,dates WHERE i.day<=last_day
    ), applied AS (
      SELECT l.payment_id,l.receivable_id,l.amount_cents FROM city_crm.financial_allocations l
      JOIN posted p ON p.id=l.payment_id AND p.kind<>'invoices' WHERE l.organization_id=$1
    ), dues AS (
      SELECT r.client_id,r.currency,r.id,r.amount_cents AS amount,a.title||' · '||r.label AS label,
        (q.issued_at AT TIME ZONE 'Europe/Athens')::date AS day,
        r.amount_cents-coalesce(x.paid,0) AS remaining
      FROM city_crm.financial_receivables r
      JOIN city_crm.financial_agreements a ON a.organization_id=$1 AND a.id=r.agreement_id
      LEFT JOIN city_crm.financial_payment_requests q ON q.organization_id=$1 AND q.receivable_id=r.id
      LEFT JOIN (SELECT receivable_id,sum(amount_cents) paid FROM applied GROUP BY 1) x ON x.receivable_id=r.id
      CROSS JOIN dates
      WHERE r.organization_id=$1 AND a.finalized_at IS NOT NULL
        AND (a.agreed_on<=last_day OR (q.issued_at AT TIME ZONE 'Europe/Athens')::date<=last_day)
        AND NOT EXISTS(SELECT 1 FROM city_crm.office_events e WHERE e.organization_id=$1
          AND e.kind='archive' AND e.target=a.id AND e.state='hidden')
    ), movements AS (
      SELECT client_id,currency,id,day,amount,'charge' AS kind,label FROM dues,dates WHERE day BETWEEN first_day AND last_day
      UNION ALL
      SELECT client_id,currency,id,day,amount,kind,label FROM posted,dates WHERE day>=first_day
    ), balances AS (
      SELECT client_id,currency,sum(remaining) FILTER(WHERE day<=last_day) AS balance,
        sum(remaining) FILTER(WHERE day IS NULL OR day>last_day) AS future
      FROM dues,dates GROUP BY 1,2
    ), credits AS (
      SELECT p.client_id,p.currency,sum(p.amount-coalesce(x.paid,0)) AS credit FROM posted p
      LEFT JOIN (SELECT payment_id,sum(amount_cents) paid FROM applied GROUP BY 1) x ON x.payment_id=p.id
      WHERE p.kind<>'invoices' GROUP BY 1,2
    ), annual AS (
      SELECT client_id,currency,
        sum(amount) FILTER(WHERE kind='charge') AS charged,sum(amount) FILTER(WHERE kind='bank') AS bank,
        sum(amount) FILTER(WHERE kind='nexi') AS nexi,sum(amount) FILTER(WHERE kind='cash') AS cash,
        sum(amount) FILTER(WHERE kind='other') AS other,sum(amount) FILTER(WHERE kind='invoices') AS invoices,
        jsonb_agg(jsonb_build_object('day',day,'amount',amount::text,'kind',kind,'label',label)
          ORDER BY day DESC,id) AS movements
      FROM movements GROUP BY 1,2
    )
    SELECT c.name,m.client_id,m.currency,coalesce(charged,0)::text AS charged,
      coalesce(bank,0)::text AS bank,coalesce(nexi,0)::text AS nexi,coalesce(cash,0)::text AS cash,
      coalesce(other,0)::text AS other,coalesce(invoices,0)::text AS invoices,
      coalesce(balance,0)::text AS balance,coalesce(future,0)::text AS future,
      coalesce(credit,0)::text AS credit,coalesce(movements,'[]'::jsonb) AS movements
    FROM (SELECT * FROM annual FULL JOIN balances USING(client_id,currency)
      FULL JOIN credits USING(client_id,currency)) m
    JOIN city_crm.clients c ON c.organization_id=$1 AND c.id=m.client_id
    WHERE movements IS NOT NULL OR balance>0 OR future>0 OR credit>0 ORDER BY c.name,m.currency,c.id
  `,[org,year])).rows;
}

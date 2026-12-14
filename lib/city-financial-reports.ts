import 'server-only';
import type {PoolClient} from 'pg';
export type BalanceRow={id:string;client_id:string;client_name:string;title:string;label:string;
 due_on:string|null;remaining:string;currency:string;overdue:boolean;kind:string|null};
export type MonthRow={month:number;currency:string;collections:string;count:number;unallocated:string};
export type Report={year:number;months:MonthRow[];balances:BalanceRow[];more:boolean};

export async function readReport(db:PoolClient,org:string,mode:'remaining'|'year',year:number,offset:number,overdue:boolean):Promise<Report>{
 const empty={year,months:[],balances:[],more:false};
 if(mode==='year'){
  const {rows}=await db.query<MonthRow>(`
   WITH allocated AS (
    SELECT payment_id,sum(amount_cents) AS total FROM city_crm.financial_allocations
    WHERE organization_id=$1 GROUP BY payment_id
   )
   SELECT extract(month FROM p.received_on)::int AS month,p.currency,count(*)::int AS count,
    sum(p.amount_cents)::text AS collections,sum(p.amount_cents-coalesce(a.total,0))::text AS unallocated
   FROM city_crm.financial_payments p LEFT JOIN allocated a ON a.payment_id=p.id
   WHERE p.organization_id=$1 AND p.reversed_payment_id IS NULL
    AND p.received_on>=make_date($2::int,1,1) AND p.received_on<make_date($2::int+1,1,1)
    AND p.received_on<=(now() AT TIME ZONE 'Europe/Athens')::date
    AND NOT EXISTS(SELECT 1 FROM city_crm.financial_payments x WHERE x.organization_id=$1 AND x.reversed_payment_id=p.id)
   GROUP BY 1,2 ORDER BY 1,2`,[org,year]);
  return {...empty,months:rows};
 }
 const {rows}=await db.query<BalanceRow>(`
  WITH paid AS (
   SELECT a.receivable_id,sum(a.amount_cents) AS total FROM city_crm.financial_allocations a
   WHERE a.organization_id=$1 AND NOT EXISTS(
    SELECT 1 FROM city_crm.financial_payments x WHERE x.organization_id=$1 AND x.reversed_payment_id=a.payment_id
   ) GROUP BY a.receivable_id
  ), clock AS (SELECT (now() AT TIME ZONE 'Europe/Athens')::date AS today)
  SELECT r.id,r.client_id,c.name AS client_name,a.title,r.label,r.due_on::text,r.currency,
   (r.amount_cents-coalesce(paid.total,0))::text AS remaining,
   coalesce(r.due_on<today,false) AS overdue,s.kind
  FROM city_crm.financial_receivables r
  JOIN city_crm.financial_agreements a ON a.organization_id=r.organization_id AND a.id=r.agreement_id
  JOIN city_crm.financial_payment_requests q ON q.organization_id=r.organization_id AND q.receivable_id=r.id
  JOIN city_crm.clients c ON c.organization_id=r.organization_id AND c.id=r.client_id
  LEFT JOIN paid ON paid.receivable_id=r.id
  LEFT JOIN city_crm.financial_billing_cycles y ON y.organization_id=r.organization_id AND y.agreement_id=r.agreement_id
  LEFT JOIN city_crm.financial_subscriptions s ON s.organization_id=y.organization_id AND s.id=y.subscription_id
  CROSS JOIN clock
  WHERE r.organization_id=$1 AND r.amount_cents>coalesce(paid.total,0)
    AND (NOT $3::boolean OR r.due_on<today)
  ORDER BY r.due_on NULLS LAST,c.name,r.id LIMIT 41 OFFSET $2`,[org,offset,overdue]);
 return {...empty,balances:rows.slice(0,40),more:rows.length>40};
}

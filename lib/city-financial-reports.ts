import 'server-only';
import type {PoolClient} from 'pg';
export type BalanceRow={hold:string|null;reason:string|null;version:number;id:string;client_id:string;client_name:string;title:string;label:string;
 due_on:string|null;remaining:string;currency:string;overdue:boolean;kind:string|null};
export type MonthRow={month:number;currency:string;collections:string;count:number;unallocated:string};
export type Report={year:number;months:MonthRow[];balances:BalanceRow[];more:boolean};

export async function readReport(db:PoolClient,org:string,mode:'remaining'|'year',year:number,offset:number,overdue:boolean,held=false):Promise<Report>{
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
  SELECT r.id,r.client_id,c.name AS client_name,a.title,r.label,h.id AS hold,h.reason,
   (SELECT count(*)::int FROM city_crm.collection_holds h2 WHERE h2.organization_id=q.organization_id AND h2.request_id=q.id) AS version,r.due_on::text,r.currency,
   (r.amount_cents-coalesce(paid.total,0))::text AS remaining,
   coalesce(r.due_on<today,false) AS overdue,s.kind
  FROM city_crm.financial_receivables r
  JOIN city_crm.financial_agreements a ON a.organization_id=r.organization_id AND a.id=r.agreement_id
  JOIN city_crm.financial_payment_requests q ON q.organization_id=r.organization_id AND q.receivable_id=r.id
  JOIN city_crm.clients c ON c.organization_id=r.organization_id AND c.id=r.client_id
  LEFT JOIN city_crm.collection_holds h ON h.organization_id=q.organization_id AND h.request_id=q.id AND h.restored_at IS NULL
  LEFT JOIN paid ON paid.receivable_id=r.id
  LEFT JOIN city_crm.financial_billing_cycles y ON y.organization_id=r.organization_id AND y.agreement_id=r.agreement_id
  LEFT JOIN city_crm.financial_subscriptions s ON s.organization_id=y.organization_id AND s.id=y.subscription_id
  CROSS JOIN clock
  WHERE r.organization_id=$1 AND NOT EXISTS(SELECT 1 FROM city_crm.office_events ev WHERE ev.organization_id=r.organization_id AND ev.target=r.agreement_id AND ev.kind='archive' AND ev.state='hidden') AND (h.id IS NOT NULL)=$4 AND (h.id IS NOT NULL OR r.amount_cents>coalesce(paid.total,0))
    AND (NOT $3::boolean OR r.due_on<today)
  ORDER BY r.due_on NULLS LAST,c.name,r.id LIMIT 41 OFFSET $2`,[org,offset,overdue,held]);
 return {...empty,balances:rows.slice(0,40),more:rows.length>40};
}

export type CostRow={id:string;kind:'expense'|'target';title:string;booked_on:string;currency:string;cents:string};
export async function costReport(db:PoolClient,org:string,year:number){
 const costs=(await db.query<CostRow>(`SELECT id,kind,title,booked_on::text,currency,amount_cents::text cents
 FROM city_crm.financial_costs WHERE organization_id=$1 AND booked_on>=make_date($2,1,1)
 AND booked_on<make_date($2+1,1,1) AND voided_at IS NULL ORDER BY booked_on DESC,created_at DESC`,[org,year])).rows;
 const previous=await readReport(db,org,'year',year-1,0,false);
 const services=(await db.query<{service_id:string;name:string;title:string;kind:string;month:number;currency:string;paid:string;due:string;renewed:boolean;cost:string|null;net:string}>(`
 SELECT s.id AS service_id,c.name,s.title,s.kind,s.cost_cents::text AS cost,(r.amount_cents-s.vat_cents)::text AS net,extract(month FROM b.due_on)::int AS month,r.currency,
 COALESCE((SELECT sum(x.amount_cents) FROM city_crm.financial_allocations x WHERE x.organization_id=r.organization_id
 AND x.receivable_id=r.id AND NOT EXISTS (SELECT 1 FROM city_crm.financial_payments p WHERE p.organization_id=x.organization_id AND p.reversed_payment_id=x.payment_id)),0)::text AS paid,
 r.amount_cents::text AS due,b.renewed_at IS NOT NULL AS renewed
 FROM city_crm.financial_billing_cycles b JOIN city_crm.financial_subscriptions s ON s.organization_id=b.organization_id AND s.id=b.subscription_id
 JOIN city_crm.clients c ON c.organization_id=s.organization_id AND c.id=s.client_id
 JOIN city_crm.financial_receivables r ON r.organization_id=b.organization_id AND r.agreement_id=b.agreement_id
 WHERE b.organization_id=$1 AND b.due_on>=make_date($2,1,1) AND b.due_on<make_date($2+1,1,1)
 ORDER BY c.name,s.title,b.due_on`,[org,year])).rows;
 return {costs,previous:previous.months,services};
}

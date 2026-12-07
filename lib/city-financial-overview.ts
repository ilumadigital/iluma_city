import 'server-only';
import type { PoolClient } from 'pg';
import type { FinancialTotals } from './city-financial-types';
import type { FinancialCurrency } from './city-financial-fields';
import { readFinancialWorkspace } from './city-financial-db';

type Upcoming = {id:string;client_id:string;client_name:string;title:string;kind:string;due_on:string;balance_cents:string;currency:FinancialCurrency};
type Forecast = {currency:FinancialCurrency;active_cents:string;planned_cents:string};
export type FinancialOverview = {
  today:string;
  totals:FinancialTotals[];
  forecast:Forecast[];
  upcoming:Upcoming[];
  pendingTransfers:number;
  more:boolean;
};

export async function readFinancialOverview(db:PoolClient,org:string,days:number):Promise<FinancialOverview> {
  const {totals}=await readFinancialWorkspace(db,org,null,0);
  const { rows:[view] } = await db.query<Omit<FinancialOverview,'totals'|'more'>>(`
    WITH clock AS (SELECT (now() AT TIME ZONE 'Europe/Athens')::date AS today),
    ledger AS (
      SELECT r.id,r.client_id,c.name AS client_name,a.title||' · '||r.label AS title,
        CASE WHEN q.id IS NOT NULL THEN 'issued' ELSE 'planned' END AS kind,
        r.due_on, r.currency,
        r.amount_cents-COALESCE((SELECT sum(x.amount_cents) FROM city_crm.financial_allocations x
          WHERE x.organization_id=r.organization_id AND x.receivable_id=r.id AND NOT EXISTS (
            SELECT 1 FROM city_crm.financial_payments reversal
            WHERE reversal.organization_id=x.organization_id AND reversal.reversed_payment_id=x.payment_id
          )),0) AS balance
      FROM city_crm.financial_receivables r
      JOIN city_crm.financial_agreements a ON a.organization_id=r.organization_id AND a.id=r.agreement_id
      JOIN city_crm.clients c ON c.organization_id=r.organization_id AND c.id=r.client_id
      LEFT JOIN city_crm.financial_payment_requests q ON q.organization_id=r.organization_id AND q.receivable_id=r.id
      WHERE r.organization_id=$1 AND r.due_on IS NOT NULL
      UNION ALL
      SELECT s.id,s.client_id,c.name,s.title,'renewal',s.next_due_on,s.currency,s.total_cents
      FROM city_crm.financial_subscriptions s JOIN city_crm.clients c ON c.organization_id=s.organization_id AND c.id=s.client_id
      WHERE s.organization_id=$1 AND s.state='active' AND c.deleted_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM city_crm.financial_billing_cycles y
          WHERE y.organization_id=s.organization_id AND y.subscription_id=s.id AND y.due_on=s.next_due_on)
    ),
    horizon AS (
      SELECT ledger.* FROM ledger,clock WHERE ledger.balance>0 AND ledger.due_on BETWEEN clock.today AND clock.today+$2::int
    ),
    forecast AS (
      SELECT currency,COALESCE(sum(balance) FILTER (WHERE kind='issued'),0)::text AS active_cents,
        COALESCE(sum(balance) FILTER (WHERE kind<>'issued'),0)::text AS planned_cents
      FROM horizon GROUP BY currency
    ),
    upcoming AS (
      SELECT id,client_id,client_name,title,kind,due_on::text,currency,balance::text AS balance_cents
      FROM horizon ORDER BY due_on,client_name,id LIMIT 101
    )
    SELECT (SELECT today::text FROM clock) AS today,
      COALESCE((SELECT jsonb_agg(f ORDER BY f.currency) FROM forecast f),'[]') AS forecast,
      COALESCE((SELECT jsonb_agg(u ORDER BY u.due_on,u.client_name,u.id) FROM upcoming u),'[]') AS upcoming,
      (SELECT count(*)::int FROM city_crm.financial_bank_submissions WHERE organization_id=$1 AND state='pending') AS "pendingTransfers"
  `,[org,days]);
  return {...view,totals,upcoming:view.upcoming.slice(0,100),more:view.upcoming.length>100};
}

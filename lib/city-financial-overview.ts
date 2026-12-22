import 'server-only';
import type { PoolClient } from 'pg';
import type { FinancialTotals } from './city-financial-types';
import type { FinancialCurrency } from './city-financial-fields';
import { readFinancialWorkspace } from './city-financial-db';

type Upcoming = {
  id:string; client_id:string; client_name:string; title:string;
  kind:'issued'|'planned'|'renewal'|'domain_expiry'|'hosting_expiry';
  due_on:string; balance_cents:string|null; currency:FinancialCurrency;
  document_id:string|null; service_kind:'domain'|'hosting'|'recurring'|null;
};
type Forecast = {
  currency:FinancialCurrency; active_cents:string; planned_cents:string; overdue_cents:string; undated_cents:string;
};
type Collections = {
  currency:FinancialCurrency; today_cents:string; month_cents:string; previous_cents:string; unlinked_cents:string|null;
  nexi_month_cents:string; bank_month_cents:string; manual_month_cents:string;
};
export type CalendarRange = 'list'|'day'|'week'|'month';
export type FinancialOverview = {
  today:string;
  startsOn:string;
  endsOn:string;
  totals:FinancialTotals[];
  forecast:Forecast[];
  collections:Collections[];
  daily:{day:string;currency:FinancialCurrency;bank:string;nexi:string;manual:string}[];
  upcoming:Upcoming[];
  pendingTransfers:number;
  activeServices:number;
  awaitingRenewals:number;
  leadsToCall:number;
  more:boolean;
};

export async function readFinancialOverview(db:PoolClient,org:string,days:number,range:CalendarRange='list',date:string|null=null):Promise<FinancialOverview> {
  const {totals}=await readFinancialWorkspace(db,org,null,0);
  const { rows:[view] } = await db.query<Omit<FinancialOverview,'totals'|'more'>>(`
    WITH clock AS (
      SELECT (now() AT TIME ZONE 'Europe/Athens')::date AS today
    ),
    dates AS (
      SELECT today,COALESCE($4::date,today) AS selected,
        date_trunc('month',today)::date AS month_start,
        CASE WHEN $2=365 THEN (today+interval '12 months')::date ELSE today+$2::int END AS forecast_end
      FROM clock
    ),
    calendar AS (
      SELECT CASE $3::text WHEN 'day' THEN selected WHEN 'week' THEN date_trunc('week',selected)::date
        WHEN 'month' THEN date_trunc('month',selected)::date ELSE today END AS start_on,
        CASE $3::text WHEN 'day' THEN selected WHEN 'week' THEN date_trunc('week',selected)::date+6
        WHEN 'month' THEN (date_trunc('month',selected)+interval '1 month - 1 day')::date ELSE forecast_end END AS end_on
      FROM dates
    ),
    payments AS MATERIALIZED (
      SELECT p.id,p.currency,p.received_on,p.amount_cents FROM city_crm.financial_payments p
      WHERE p.organization_id=$1 AND p.reversed_payment_id IS NULL AND NOT EXISTS (
        SELECT 1 FROM city_crm.financial_payments x WHERE x.organization_id=$1 AND x.reversed_payment_id=p.id
      )
    ),
    paid AS (
      SELECT a.receivable_id,sum(a.amount_cents) AS amount
      FROM city_crm.financial_allocations a JOIN payments p ON p.id=a.payment_id
      WHERE a.organization_id=$1 GROUP BY a.receivable_id
    ),
    open_receivables AS MATERIALIZED (
      SELECT r.id,r.client_id,c.name AS client_name,a.title||' · '||r.label AS title,
        CASE WHEN q.id IS NOT NULL THEN 'issued' ELSE 'planned' END AS kind,
        r.due_on,r.currency,r.amount_cents-COALESCE(paid.amount,0) AS balance,
        d.id AS document_id,NULL::text AS service_kind
      FROM city_crm.financial_receivables r
      JOIN city_crm.financial_agreements a ON a.organization_id=r.organization_id AND a.id=r.agreement_id
      JOIN city_crm.clients c ON c.organization_id=r.organization_id AND c.id=r.client_id
      LEFT JOIN city_crm.financial_payment_requests q ON q.organization_id=r.organization_id AND q.receivable_id=r.id
      LEFT JOIN city_crm.financial_documents d ON d.organization_id=q.organization_id AND d.request_id=q.id
      LEFT JOIN paid ON paid.receivable_id=r.id
      WHERE r.organization_id=$1 AND NOT EXISTS(SELECT 1 FROM city_crm.office_events ev WHERE ev.organization_id=r.organization_id AND ev.target=r.agreement_id AND ev.kind='archive' AND ev.state='hidden') AND NOT EXISTS(SELECT 1 FROM city_crm.collection_holds h WHERE h.organization_id=q.organization_id AND h.request_id=q.id AND h.restored_at IS NULL) AND r.amount_cents>COALESCE(paid.amount,0)
    ),
    services AS MATERIALIZED (
      SELECT s.*,c.name AS client_name FROM city_crm.financial_subscriptions s
      JOIN city_crm.clients c ON c.organization_id=s.organization_id AND c.id=s.client_id
      WHERE s.organization_id=$1 AND s.state='active' AND c.deleted_at IS NULL
    ),
    scheduled AS (
      SELECT s.id,s.client_id,s.client_name,s.title,'renewal' AS kind,s.next_due_on AS due_on,
        s.currency,s.total_cents AS balance,NULL::uuid AS document_id,s.kind AS service_kind
      FROM services s WHERE (s.kind<>'recurring' OR s.expires_on IS NULL OR s.next_due_on<=s.expires_on) AND NOT EXISTS (
        SELECT 1 FROM city_crm.financial_billing_cycles y
        WHERE y.organization_id=s.organization_id AND y.subscription_id=s.id AND y.due_on=s.next_due_on
      )
    ),
    ledger AS (
      SELECT * FROM open_receivables UNION ALL SELECT * FROM scheduled
    ),
    projected_cycles AS (
      SELECT s.currency,confirmed.due_on,s.total_cents AS balance
      FROM services s CROSS JOIN dates
      CROSS JOIN generate_series(1,12) AS cycle(number)
      CROSS JOIN LATERAL (
        SELECT date_trunc('month',s.next_due_on)+make_interval(months=>s.billing_months*cycle.number) AS month_start
      ) next_month
      CROSS JOIN LATERAL (
        SELECT (next_month.month_start+
          (LEAST(s.billing_day,extract(day FROM next_month.month_start+interval '1 month - 1 day')::int)-1)
          *interval '1 day')::date AS due_on
      ) confirmed
      WHERE s.kind='recurring' AND confirmed.due_on BETWEEN today AND forecast_end
        AND (s.expires_on IS NULL OR confirmed.due_on<=s.expires_on)
        AND NOT EXISTS (
          SELECT 1 FROM city_crm.financial_billing_cycles y
          WHERE y.organization_id=s.organization_id AND y.subscription_id=s.id AND y.due_on=confirmed.due_on
        )
    ),
    forecast AS (
      SELECT currency,
        COALESCE(sum(balance) FILTER (WHERE kind='issued' AND due_on BETWEEN today AND forecast_end),0)::text AS active_cents,
        COALESCE(sum(balance) FILTER (WHERE kind<>'issued' AND due_on BETWEEN today AND forecast_end),0)::text AS planned_cents,
        COALESCE(sum(balance) FILTER (WHERE due_on<today),0)::text AS overdue_cents,
        COALESCE(sum(balance) FILTER (WHERE due_on IS NULL),0)::text AS undated_cents
      FROM (
        SELECT currency,kind,due_on,balance FROM ledger
        UNION ALL SELECT currency,'projection',due_on,balance FROM projected_cycles
      ) expected CROSS JOIN dates GROUP BY currency
    ),
    nexi_payments AS (
      SELECT DISTINCT f.after_state->>'paymentId' AS payment_id
      FROM city_crm.nexi_live_attempts n
      JOIN city_crm.financial_changes f ON f.organization_id=n.organization_id AND f.idempotency_key=n.ledger_key
      WHERE n.organization_id=$1 AND n.operation_id IS NOT NULL AND f.action='collect'
    ),
    daily_sources AS (
      SELECT p.currency,p.received_on,
        sum(p.amount_cents) FILTER (WHERE n.payment_id IS NOT NULL) AS nexi_cents,
        sum(p.amount_cents) FILTER (WHERE n.payment_id IS NULL AND b.id IS NOT NULL) AS bank_cents,
        sum(p.amount_cents) FILTER (WHERE n.payment_id IS NULL AND b.id IS NULL) AS manual_cents
      FROM payments p CROSS JOIN dates
      LEFT JOIN nexi_payments n ON n.payment_id=p.id::text
      LEFT JOIN city_crm.financial_bank_submissions b ON b.organization_id=$1 AND b.payment_id=p.id AND b.state='confirmed'
      WHERE p.received_on BETWEEN LEAST(month_start,today-6) AND today GROUP BY p.currency,p.received_on
    ),
    monthly_sources AS (
      SELECT currency,sum(nexi_cents) AS nexi_cents,sum(bank_cents) AS bank_cents,sum(manual_cents) AS manual_cents
      FROM daily_sources CROSS JOIN dates WHERE received_on>=month_start GROUP BY currency
    ),
    collections AS (
      SELECT p.currency,
        COALESCE(sum(p.amount_cents) FILTER (WHERE received_on=today),0)::text AS today_cents,
        COALESCE(sum(p.amount_cents) FILTER (WHERE received_on BETWEEN month_start AND today),0)::text AS month_cents,
        COALESCE(sum(p.amount_cents) FILTER (WHERE received_on>=month_start-interval '1 month' AND received_on<month_start),0)::text AS previous_cents,
        CASE WHEN p.currency='EUR' THEN sum(GREATEST(0,p.amount_cents-COALESCE(i.amount,0)))::text END AS unlinked_cents
      FROM payments p CROSS JOIN dates
      LEFT JOIN (
        SELECT payment_id,sum(amount_cents) AS amount FROM city_crm.financial_invoice_allocations
        WHERE organization_id=$1 AND voided_at IS NULL GROUP BY payment_id
      ) i ON i.payment_id=p.id
      WHERE received_on<=today GROUP BY p.currency
    ),
    calendar_entries AS (
      SELECT * FROM ledger
      UNION ALL
      SELECT id,client_id,client_name,title,kind||'_expiry',expires_on,currency,
        NULL::numeric,NULL::uuid,kind
      FROM services WHERE kind IN ('domain','hosting') AND expires_on IS NOT NULL
    ),
    upcoming AS (
      SELECT id,client_id,client_name,title,kind,due_on::text,currency,balance::text AS balance_cents,document_id,service_kind
      FROM calendar_entries CROSS JOIN calendar
      WHERE due_on BETWEEN start_on AND end_on
      ORDER BY due_on,client_name,kind,id LIMIT 101
    )
    SELECT (SELECT today::text FROM dates) AS today,
      (SELECT start_on::text FROM calendar) AS "startsOn",
      (SELECT end_on::text FROM calendar) AS "endsOn",
      COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'day',received_on::text,'currency',currency,'bank',coalesce(bank_cents,0)::text,
        'nexi',coalesce(nexi_cents,0)::text,'manual',coalesce(manual_cents,0)::text
      ) ORDER BY received_on,currency) FROM daily_sources),'[]') AS daily,
      COALESCE((SELECT jsonb_agg(f ORDER BY f.currency) FROM forecast f),'[]') AS forecast,
      COALESCE((SELECT jsonb_agg(report ORDER BY report.currency) FROM (
        SELECT c.*,COALESCE(m.nexi_cents,0)::text AS nexi_month_cents,COALESCE(m.bank_cents,0)::text AS bank_month_cents,
          COALESCE(m.manual_cents,0)::text AS manual_month_cents
        FROM collections c LEFT JOIN monthly_sources m USING (currency)
      ) report),'[]') AS collections,
      COALESCE((SELECT jsonb_agg(u ORDER BY u.due_on,u.client_name,u.kind,u.id) FROM upcoming u),'[]') AS upcoming,
      (SELECT count(*)::int FROM city_crm.financial_bank_submissions WHERE organization_id=$1 AND state='pending') AS "pendingTransfers",
      (SELECT count(*)::int FROM services WHERE kind<>'recurring' OR expires_on IS NULL OR expires_on>=(SELECT today FROM dates)) AS "activeServices" ,
      (SELECT count(*)::int FROM city_crm.leads
        WHERE organization_id=$1 AND deleted_at IS NULL AND client_id IS NULL AND status='to_call') AS "leadsToCall",
      (SELECT count(*)::int
        FROM services s JOIN city_crm.financial_billing_cycles y
          ON y.organization_id=s.organization_id AND y.subscription_id=s.id AND y.due_on=s.next_due_on
        JOIN city_crm.financial_receivables r ON r.organization_id=y.organization_id AND r.agreement_id=y.agreement_id AND r.ordinal=1
        JOIN paid ON paid.receivable_id=r.id
        WHERE s.kind IN ('domain','hosting') AND y.renewed_at IS NULL AND paid.amount>=r.amount_cents
      ) AS "awaitingRenewals"
  `,[org,days,range,date]);
  return {...view,totals,upcoming:view.upcoming.slice(0,100),more:view.upcoming.length>100};
}

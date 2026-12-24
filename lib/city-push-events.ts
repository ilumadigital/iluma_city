import 'server-only';
import type { PoolClient } from 'pg';
import { receiptCents } from './city-receipt-amounts';
import type { PushFacts, PushKind } from './city-push-fields';

export type EventKind = Exclude<PushKind, 'test'>;

export function isLeadEvent(kind: EventKind) {
  return ['lead','callback', 'orange', 'red', 'converted'].includes(kind);
}

// Re-evaluate the current credentials, cancellation and archive permissions on every attempt.
export const incomeSource = `FROM city_crm.income_push_events i
  JOIN city_crm.mydata_records r USING (organization_id,credentials_at,mark)
  JOIN city_crm.integration_credentials c ON c.organization_id=i.organization_id
    AND c.provider='mydata' AND c.updated_at=i.credentials_at
  WHERE i.organization_id=$1 AND r.cancellation IS NULL AND i.created_at>=now()-interval '1 day'`;

// Fetch only claimed events, under the recipient's current permissions, immediately
// before delivery. Nothing identifying is copied to the durable delivery queue.
export async function pushFacts(db: PoolClient, org: string, key: string) {
  const [kind, id, cycle] = key.split(':');
  const first = async (sql: string, params = [org, id]): Promise<PushFacts | undefined> =>
    (await db.query<PushFacts>(sql, params)).rows[0];

  switch (kind) {
    case 'callback':
      return first(`SELECT l.id AS "leadId",l.company_name AS company,w.details->>'fullName' AS "leadName",
        to_char(f.callback_at,'HH24:MI') AS "callbackTime",l.phone AS "callbackPhone"
        FROM city_crm.lead_followups f JOIN city_crm.leads l ON (l.organization_id,l.id)=(f.organization_id,f.lead_id)
        LEFT JOIN city_crm.website_lead_submissions w ON (w.organization_id,w.lead_id)=(l.organization_id,l.id)
        WHERE f.organization_id=$1 AND f.id=$2 AND f.cancelled_at IS NULL AND l.deleted_at IS NULL
        AND l.client_id IS NULL AND l.status IN ('to_call','retry')
        AND f.callback_at BETWEEN (now() AT TIME ZONE 'Europe/Athens')-interval '30 minutes' AND (now() AT TIME ZONE 'Europe/Athens')
        AND EXISTS(SELECT 1 FROM city_crm.members m WHERE m.organization_id=$1 AND m.auth_user_id=current_setting('app.city_user_id',true) AND m.role IN ('owner','admin','sales'))`);
    case 'lead':
    case 'orange':
    case 'red':
      return first(
        `
        SELECT w.details->>'fullName' AS "leadName", l.company_name AS company,
          coalesce((SELECT f.service FROM city_crm.lead_followups f
            WHERE f.organization_id=l.organization_id AND f.lead_id=l.id
              AND f.wake_at=l.timer_started_at AND f.activated_at IS NOT NULL AND f.cancelled_at IS NULL
            ORDER BY f.created_at DESC LIMIT 1), w.details->>'service') AS service,
          l.timer_started_at IS NOT NULL AS followup
        FROM city_crm.leads l LEFT JOIN city_crm.website_lead_submissions w
          ON w.organization_id=l.organization_id AND w.lead_id=l.id
        WHERE l.organization_id=$1 AND l.id=$2 AND l.deleted_at IS NULL AND l.client_id IS NULL
          AND l.status IN ('to_call','retry') AND coalesce(extract(epoch FROM l.timer_started_at)::text,'')=$3`,
        [org, id, cycle || ''],
      );
    case 'converted':
      return first(`
        SELECT coalesce(nullif(w.details->>'fullName',''),l.company_name) AS "leadName",
          c.id AS "clientId", c.name AS company
        FROM city_crm.leads l JOIN city_crm.clients c ON c.organization_id=l.organization_id AND c.id=l.client_id
        LEFT JOIN city_crm.website_lead_submissions w ON w.organization_id=l.organization_id AND w.lead_id=l.id
        WHERE l.organization_id=$1 AND l.id=$2 AND l.deleted_at IS NULL AND c.deleted_at IS NULL`);
    case 'offer':
      return first(`
        SELECT p.id AS "offerId", p.title AS "offerTitle", c.name AS company
        FROM city_crm.proposals p JOIN city_crm.clients c ON c.organization_id=p.organization_id AND c.id=p.client_id
        WHERE p.organization_id=$1 AND p.id=$2 AND p.state='accepted'`);
    case 'deposit':
      return first(`
        SELECT c.name AS company, s.declared_cents::text AS "amountCents", r.currency, a.title AS project
        FROM city_crm.financial_bank_submissions s
        JOIN city_crm.financial_payment_requests q ON q.organization_id=s.organization_id AND q.id=s.request_id
        JOIN city_crm.financial_receivables r ON r.organization_id=q.organization_id AND r.id=q.receivable_id
        JOIN city_crm.financial_agreements a ON a.organization_id=r.organization_id AND a.id=r.agreement_id
        JOIN city_crm.clients c ON c.organization_id=r.organization_id AND c.id=r.client_id
        WHERE s.organization_id=$1 AND s.id=$2 AND s.state='pending'`);
    case 'payment':
      return first(`
        SELECT c.name AS company, p.amount_cents::text AS "amountCents", p.currency, p.method,
          p.method='other' AND EXISTS (
            SELECT 1 FROM city_crm.financial_changes h
            JOIN city_crm.nexi_live_attempts n ON n.organization_id=h.organization_id AND n.ledger_key=h.idempotency_key
            WHERE h.organization_id=p.organization_id AND h.actor_user_id=p.created_by AND h.action='collect'
              AND h.after_state->>'paymentId'=p.id::text AND n.operation_id IS NOT NULL
          ) AS nexi,
          (SELECT string_agg(DISTINCT a.title,' / ' ORDER BY a.title)
            FROM city_crm.financial_allocations x
            JOIN city_crm.financial_receivables r ON r.organization_id=x.organization_id AND r.id=x.receivable_id
            JOIN city_crm.financial_agreements a ON a.organization_id=r.organization_id AND a.id=r.agreement_id
            WHERE x.organization_id=p.organization_id AND x.payment_id=p.id AND x.amount_cents>0) AS project
        FROM city_crm.financial_payments p
        JOIN city_crm.clients c ON c.organization_id=p.organization_id AND c.id=p.client_id
        WHERE p.organization_id=$1 AND p.id=$2 AND p.reversed_payment_id IS NULL AND NOT EXISTS (
          SELECT 1 FROM city_crm.financial_payments v WHERE v.organization_id=$1 AND v.reversed_payment_id=p.id)`);
    case 'receipt':
      return first(`
        SELECT string_agg(DISTINCT c.name,' / ' ORDER BY c.name) AS company, sum(r.amount_cents)::text AS "amountCents"
        FROM city_crm.invoice_receipts r JOIN city_crm.clients c ON c.organization_id=r.organization_id AND c.id=r.client_id
        WHERE r.organization_id=$1 AND coalesce(r.batch_id,r.id)=$2 AND r.voided_at IS NULL
        HAVING count(*)>0`);
    case 'income': {
      const { rows: [invoice] } = await db.query<{
        mark: string; number: string; gross: string; company: string | null;
      }>(`SELECT i.mark,concat_ws(' / ',r.document->>'series',r.document->>'serial') AS number,
        r.document->>'gross' AS gross,coalesce((
          SELECT CASE WHEN count(*)=1 THEN min(buyer.name) END
          FROM city_crm.client_billing_profiles b JOIN city_crm.clients buyer
            ON buyer.organization_id=b.organization_id AND buyer.id=b.client_id AND buyer.deleted_at IS NULL
          WHERE b.organization_id=i.organization_id AND b.vat_country=r.document->>'counterpart_country'
            AND b.vat_number=r.document->>'counterpart_vat'),r.document->>'counterpart_name') AS company
        ${incomeSource} AND i.id=$2`, [org, id]);
      if (!invoice) return;
      return { invoiceMark: invoice.mark, invoiceNumber: invoice.number, company: invoice.company,
        amountCents: receiptCents(invoice.gross)?.toString() };
    }
    case 'invoice':
      return first(`
        SELECT c.name AS company,p.amount_cents::text AS "amountCents",p.currency
        FROM city_crm.office_events e JOIN city_crm.financial_payments p ON p.organization_id=e.organization_id AND p.id=e.target
        JOIN city_crm.clients c ON c.organization_id=p.organization_id AND c.id=p.client_id
        WHERE e.organization_id=$1 AND e.kind='invoice' AND e.target=$2 AND e.state='open'
          AND p.reversed_payment_id IS NULL AND NOT EXISTS (
            SELECT 1 FROM city_crm.financial_payments v WHERE v.organization_id=$1 AND v.reversed_payment_id=e.target)`);
  }
}

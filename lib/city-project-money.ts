import 'server-only';
import type { PoolClient } from 'pg';
import { financialId } from './city-financial-fields';
import { CityAccessError } from './city-tenant';
import type { ProjectLine } from './city-work-fields';

export async function projectLines(db: PoolClient, org: string, cards: string[]) {
  if (!cards.length) return [];
  // Aggregate allocations before grouping by agreement. Unallocated credit is not project income.
  const { rows } = await db.query<ProjectLine>(
    `WITH linked AS (
 SELECT l.id AS link,l.card_id,l.kind,l.deposit,a.id AS agreement,a.title,a.currency,
 a.finalized_at IS NULL AS draft,a.total_cents::text AS total
 FROM city_crm.project_agreements l JOIN city_crm.financial_agreements a
 ON a.organization_id=l.organization_id AND a.id=l.agreement_id AND a.client_id=l.client_id
 WHERE l.organization_id=$1 AND NOT EXISTS(SELECT 1 FROM city_crm.office_events ev WHERE ev.organization_id=$1 AND ev.target=a.id AND ev.kind='archive' AND ev.state='hidden') AND l.card_id=ANY($2::uuid[]) AND l.released_at IS NULL
 ), installment AS (
 SELECT r.agreement_id,r.ordinal,r.amount_cents,q.id IS NOT NULL AS active,
 EXISTS(SELECT 1 FROM city_crm.collection_holds h WHERE h.organization_id=$1 AND h.request_id=q.id AND h.restored_at IS NULL) AS held,
 COALESCE((SELECT sum(x.amount_cents) FROM city_crm.financial_allocations x
 WHERE x.organization_id=$1 AND x.receivable_id=r.id AND NOT EXISTS
 (SELECT 1 FROM city_crm.financial_payments p WHERE p.organization_id=$1 AND p.reversed_payment_id=x.payment_id)),0) AS paid
 FROM city_crm.financial_receivables r JOIN linked a ON a.agreement=r.agreement_id
 LEFT JOIN city_crm.financial_payment_requests q ON q.organization_id=$1 AND q.receivable_id=r.id
 WHERE r.organization_id=$1
 ), totals AS (
 SELECT agreement_id,sum(paid) AS paid,sum(amount_cents-paid) FILTER(WHERE active AND NOT held) AS due,
 sum(amount_cents-paid) FILTER(WHERE NOT active) AS future,
 sum(amount_cents-paid) FILTER(WHERE held) AS held,
 sum(amount_cents) FILTER(WHERE ordinal=1) AS upfront,sum(paid) FILTER(WHERE ordinal=1) AS upfront_paid
 FROM installment GROUP BY agreement_id)
 SELECT a.*,coalesce(t.paid,0)::text AS paid,coalesce(t.due,0)::text AS due,coalesce(t.held,0)::text AS held,
 coalesce(t.future,0)::text AS future,coalesce(t.upfront,0)::text AS upfront,coalesce(t.upfront_paid,0)::text AS upfront_paid
 FROM linked a LEFT JOIN totals t ON a.agreement=t.agreement_id ORDER BY a.kind,a.title,a.agreement`,
    [org, cards],
  );
  return rows;
}

export async function projectOptions(db: PoolClient, org: string, id: string) {
  const { rows } = await db.query(
    `SELECT a.id,a.title,a.agreed_on::text AS date,a.total_cents::text AS total,
 a.currency,a.finalized_at IS NULL AS draft,a.version FROM city_crm.work_items w
 JOIN city_crm.financial_agreements a ON a.organization_id=w.organization_id AND a.client_id=w.client_id
 WHERE w.organization_id=$1 AND w.id=$2 AND w.kind='board' AND NOT w.archived
 AND NOT EXISTS(SELECT 1 FROM city_crm.project_agreements l WHERE l.organization_id=$1
  AND l.agreement_id=a.id AND l.released_at IS NULL)
 ORDER BY a.created_at DESC,a.id`,
    [org, id],
  );
  return { options: rows };
}

export async function projectAction(db: PoolClient, org: string, raw: Record<string, unknown>) {
  const id = financialId(raw.id);
  const {
    rows: [card],
  } = await db.query(
    `SELECT client_id,version FROM city_crm.work_items
 WHERE organization_id=$1 AND id=$2 AND kind='board' AND NOT archived FOR UPDATE`,
    [org, id],
  );
  if (!card?.client_id || card.version !== raw.version)
    throw new CityAccessError(409, 'Έλεγξε τον πελάτη και ανανέωσε την κάρτα.');
  if (raw.action === 'unlink') {
    const release = await db.query(
      `UPDATE city_crm.project_agreements SET released_at=now(),released_by=current_setting('app.city_user_id')
 WHERE organization_id=$1 AND card_id=$2 AND id=$3 AND released_at IS NULL`,
      [org, id, financialId(raw.link)],
    );
    if (!release.rowCount) throw new CityAccessError(409, 'Η σύνδεση έχει αλλάξει. Κάνε ανανέωση.');
    return { ok: true };
  }
  if (
    raw.action !== 'link' ||
    (raw.kind !== 'base' && raw.kind !== 'extra') ||
    typeof raw.deposit !== 'boolean'
  )
    throw new CityAccessError(400, 'Έλεγξε τον τύπο σύνδεσης.');
  const agreement = financialId(raw.agreement);
  const {
    rows: [a],
  } = await db.query(
    `SELECT version FROM city_crm.financial_agreements
 WHERE organization_id=$1 AND id=$2 AND client_id=$3 FOR UPDATE`,
    [org, agreement, card.client_id],
  );
  if (!a || a.version !== raw.agreementVersion)
    throw new CityAccessError(409, 'Η συμφωνία άλλαξε ή δεν ανήκει στον πελάτη.');
  const added = await db.query(
    `INSERT INTO city_crm.project_agreements(organization_id,card_id,client_id,agreement_id,kind,deposit)
 VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING id`,
    [org, id, card.client_id, agreement, raw.kind, raw.deposit],
  );
  if (!added.rowCount)
    throw new CityAccessError(409, 'Η συμφωνία έχει συνδεθεί ή υπάρχει ήδη κύρια συμφωνία.');
  return { ok: true };
}

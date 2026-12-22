import 'server-only';
import { deleteCollectionRecord } from './city-collection-deletion';
import type { PoolClient } from 'pg';
import { financialId, financialText, financialVersion } from './city-financial-fields';
import { lockPaymentChoice } from './city-payment-links';
import { CityAccessError } from './city-tenant';

function changed(): never {
  throw new CityAccessError(409, 'Η εγγραφή άλλαξε ή διαγράφηκε. Έλεγξε ξανά τη λίστα.');
}

// A subscription can have many independent agreements. Suppress outstanding proforma
// notifications without cancelling past invoices, receipts or payment allocations.
async function stopMail(db: PoolClient, org: string, requests: string[]) {
  if (!requests.length) return;
  const { rows } = await db.query(
    `SELECT q.id,q.lease_until>now() AS sending FROM city_crm.financial_email_queue q
      JOIN city_crm.financial_documents d ON d.organization_id=q.organization_id AND d.id=q.document_id
      WHERE q.organization_id=$1 AND d.request_id=ANY($2::uuid[]) AND q.finished_as IS NULL
      ORDER BY q.id FOR UPDATE OF q`,
    [org, requests],
  );
  if (rows.some((r) => r.sending))
    throw new CityAccessError(409, 'Γίνεται αποστολή email. Δοκίμασε ξανά μόλις ολοκληρωθεί.');
  if (rows.length)
    await db.query(
      `UPDATE city_crm.financial_email_queue SET finished_as='suppressed',last_error='record_deleted'
     WHERE organization_id=$1 AND id=ANY($2::uuid[])`,
      [org, rows.map((r) => r.id)],
    );
}

async function stopCollection(db: PoolClient, org: string, id: string, input: Record<string, unknown>) {
  const { rows } = await db.query(
    `SELECT q.id FROM city_crm.financial_receivables r
     JOIN city_crm.financial_payment_requests q ON q.organization_id=r.organization_id AND q.receivable_id=r.id
     WHERE r.organization_id=$1 AND r.agreement_id=$2 ORDER BY q.id`,
    [org, id],
  );
  const requests = rows.map((row) => row.id);
  for (const request of requests) {
    const choice = await lockPaymentChoice(db, org, request);
    if (choice.card || choice.bank)
      throw new CityAccessError(
        409,
        'Υπάρχει πληρωμή ή κατάθεση σε εξέλιξη. Ολοκλήρωσε πρώτα τον έλεγχό της.',
      );
  }
  const {
    rows: [ledger],
  } = await db.query(
    `SELECT coalesce(sum(a.amount_cents),0)::text AS paid FROM city_crm.financial_allocations a
     JOIN city_crm.financial_receivables r ON r.organization_id=a.organization_id AND r.id=a.receivable_id
     WHERE r.organization_id=$1 AND r.agreement_id=$2 AND NOT EXISTS (
     SELECT 1 FROM city_crm.financial_payments x WHERE x.organization_id=$1 AND x.reversed_payment_id=a.payment_id)`,
    [org, id],
  );
  if (ledger.paid !== input.paidCents) changed();
  if (ledger.paid !== '0' && input.keepPayments !== true)
    throw new CityAccessError(409, 'Επιβεβαίωσε ότι οι πληρωμές θα παραμείνουν καταχωρισμένες.');
  await stopMail(db, org, requests);
  await db.query(
    'UPDATE city_crm.financial_public_links SET revoked_at=now() WHERE organization_id=$1 AND request_id=ANY($2::uuid[]) AND revoked_at IS NULL',
    [org, requests],
  );
  await db.query(
    `UPDATE city_crm.project_agreements SET released_at=now(),released_by=current_setting('app.city_user_id')
   WHERE organization_id=$1 AND agreement_id=$2 AND released_at IS NULL`,
    [org, id],
  );
  await db.query(
    `UPDATE city_crm.office_events SET state='deleted' WHERE organization_id=$1 AND
   ((kind='settlement' AND target=$2 AND state='pending') OR
    (kind='accepted' AND state='waiting' AND target IN
      (SELECT id FROM city_crm.proposals WHERE organization_id=$1 AND agreement_id=$2)))`,
    [org, id],
  );
}

// Called inside the same tenant transaction as all cleanup and live notifications.
export async function deleteFinancialRecord(db: PoolClient, org: string, input: Record<string, unknown>) {
  const id = financialId(input.id);
  const reason = financialText(input.reason, 500, 'Αιτιολογία', true);
  const kind = input.kind;
  if (kind === 'deposit' || kind === 'payment' || kind === 'invoice_task')
    return deleteCollectionRecord(db,org,kind,id,reason,input);
  const version = financialVersion(input.version);
  if (kind !== 'proposal' && kind !== 'agreement' && kind !== 'subscription' && kind !== 'renewal')
    throw new CityAccessError(400, 'Άγνωστος τύπος εγγραφής.');
  const table =
    kind === 'proposal'
      ? 'proposals'
      : kind === 'agreement'
        ? 'financial_agreements'
        : 'financial_subscriptions';
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
    org + ':delete:' + kind + ':' + id,
  ]);
  const prior = await db.query(
    'SELECT 1 FROM city_crm.record_deletions WHERE organization_id=$1 AND kind=$2 AND target=$3',
    [org, kind, id],
  );
  if (prior.rowCount) return;
  const {
    rows: [record],
  } = await db.query(`SELECT client_id,title FROM city_crm.${table} WHERE organization_id=$1 AND id=$2`, [
    org,
    id,
  ]);
  if (!record) throw new CityAccessError(404, 'Δεν βρέθηκε η εγγραφή.');
  // The acceptance path takes the offer row lock before the client's ledger lock.
  if (kind === 'proposal' && input.state === 'open') {
    const result = await db.query(
      `UPDATE city_crm.proposals SET state='withdrawn',resolved_at=now()
      WHERE organization_id=$1 AND id=$2 AND state='open' AND revision=$3`,
      [org, id, version],
    );
    if (!result.rowCount) changed();
  }
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
    org + ':financial:client:' + record.client_id,
  ]);
  if (kind === 'proposal') {
    const {
      rows: [offer],
    } = await db.query(
      `SELECT p.state,p.revision,
      a.id IS NOT NULL AND (a.finalized_at IS NULL OR EXISTS(
        SELECT 1 FROM city_crm.office_events e WHERE e.organization_id=$1 AND e.kind='settlement'
        AND e.target=a.id AND e.state='pending')) AS pending
      FROM city_crm.proposals p LEFT JOIN city_crm.financial_agreements a
        ON a.organization_id=p.organization_id AND a.id=p.agreement_id
      WHERE p.organization_id=$1 AND p.id=$2`,
      [org, id],
    );
    if (
      !offer ||
      offer.revision !== version ||
      offer.state !== (input.state === 'open' ? 'withdrawn' : input.state)
    )
      changed();
    if (offer.pending)
      throw new CityAccessError(
        409,
        'Η προσφορά χρειάζεται για εκκρεμή συμφωνία. Οριστικοποίησε ή διέγραψε πρώτα τη συμφωνία από την καρτέλα του πελάτη.',
      );
    await db.query(
      "UPDATE city_crm.office_events SET state='deleted' WHERE organization_id=$1 AND target=$2 AND kind='accepted' AND state='waiting'",
      [org, id],
    );
  } else if (kind === 'agreement') {
    const agreement = await db.query(
      'SELECT 1 FROM city_crm.financial_agreements WHERE organization_id=$1 AND id=$2 AND version=$3 FOR UPDATE',
      [org, id, version],
    );
    if (!agreement.rowCount) changed();
    await stopCollection(db, org, id, input);
  } else {
    const service = await db.query(
      `UPDATE city_crm.financial_subscriptions SET state='cancelled',version=version+1
     WHERE organization_id=$1 AND id=$2 AND version=$3 AND (kind='recurring')=$4`,
      [org, id, version, kind === 'subscription'],
    );
    if (!service.rowCount) changed();
    const { rows } = await db.query(
      `SELECT q.id FROM city_crm.financial_billing_cycles y
     JOIN city_crm.financial_receivables r ON r.organization_id=y.organization_id AND r.agreement_id=y.agreement_id
     JOIN city_crm.financial_payment_requests q ON q.organization_id=r.organization_id AND q.receivable_id=r.id
     WHERE y.organization_id=$1 AND y.subscription_id=$2`,
      [org, id],
    );
    await stopMail(
      db,
      org,
      rows.map((r) => r.id),
    );
  }
  await db.query(
    `INSERT INTO city_crm.record_deletions(organization_id,kind,target,client_id,title,reason)
    VALUES($1,$2,$3,$4,$5,$6)`,
    [org, kind, id, record.client_id, record.title, reason],
  );
}

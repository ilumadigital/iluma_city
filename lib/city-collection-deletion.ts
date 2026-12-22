import 'server-only';
import { statementMoney } from './city-client-statement';
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { applyFinancialAction } from './city-financial-db';
import { CityAccessError } from './city-tenant';
import { nexiPaymentSql } from './city-payment-source';

function changed(): never {
  throw new CityAccessError(409,'Η εγγραφή άλλαξε. Έλεγξε ξανά την κατάσταση και το ποσό της.');
}

// Work under the same customer lock as bank review and manual collection.
// A repeat from either page must never produce a second reversal.
export async function deleteCollectionRecord(
  db: PoolClient, org: string, kind: 'deposit'|'payment'|'invoice_task',
  id: string, reason: string, input: Record<string,unknown>,
) {
  const prior = async () => (await db.query(
    'SELECT 1 FROM city_crm.record_deletions WHERE organization_id=$1 AND kind=$2 AND target=$3',
    [org,kind,id],
  )).rowCount;
  if (await prior()) return;
  const {rows:[owner]}=await db.query(
    kind==='deposit' ? `SELECT r.client_id FROM city_crm.financial_bank_submissions s
      JOIN city_crm.financial_payment_requests q ON q.organization_id=s.organization_id AND q.id=s.request_id
      JOIN city_crm.financial_receivables r ON r.organization_id=q.organization_id AND r.id=q.receivable_id
      WHERE s.organization_id=$1 AND s.id=$2`
    : 'SELECT client_id FROM city_crm.financial_payments WHERE organization_id=$1 AND id=$2',
    [org,id]);
  if(!owner) {
    if(await prior())return;
    throw new CityAccessError(404,'Δεν βρέθηκε η εγγραφή.');
  }
  const client=owner.client_id;
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[org+':financial:client:'+client]);
  if (await prior()) return;
  const record=async(type:string, target:string, title:string)=>db.query(
    `INSERT INTO city_crm.record_deletions(organization_id,kind,target,client_id,title,reason)
     VALUES($1,$2,$3,$4,$5,$6)`,[org,type,target,client,title,reason]);

  if(kind==='deposit'){
    const {rows:[s]}=await db.query(`
      SELECT s.state, s.bank_snapshot->>'name' AS name,
        EXISTS(SELECT 1 FROM city_crm.financial_payments v WHERE v.organization_id=s.organization_id
          AND v.reversed_payment_id=s.payment_id) AS reversed
      FROM city_crm.financial_bank_submissions s WHERE s.organization_id=$1 AND s.id=$2`,[org,id]);
    // A confirmed deposit with a live payment can only be removed through
    // the amount-confirmed payment flow below.
    if(!s || s.state!==input.state || (s.state==='confirmed'&&!s.reversed))changed();
    if(s.state==='pending') {
      const updated=await db.query(`
        UPDATE city_crm.financial_bank_submissions SET state='rejected',reviewed_at=now(),
          reviewed_by=current_setting('app.city_user_id'),review_note=$3
        WHERE organization_id=$1 AND id=$2 AND state='pending'`,[org,id,reason]);
      if(!updated.rowCount)changed();
    }
    await record(kind,id,s.name || 'Καταθετήριο');
    return;
  }

  const {rows:[p]}=await db.query(`
    SELECT p.amount_cents::text AS amount,p.currency,p.received_on::text AS day,
      current_setting('app.city_user_id') AS actor,(now() AT TIME ZONE 'Europe/Athens')::date::text AS today,
      ${nexiPaymentSql} AS nexi
    FROM city_crm.financial_payments p
    WHERE p.organization_id=$1 AND p.id=$2 AND p.reversed_payment_id IS NULL
      AND NOT EXISTS(SELECT 1 FROM city_crm.financial_payments v
        WHERE v.organization_id=p.organization_id AND v.reversed_payment_id=p.id)`,[org,id]);
  if(!p)changed();
  const title = p.day+' · '+statementMoney(BigInt(p.amount),p.currency);
  if(kind==='invoice_task'){
    if(!['open','progress','done'].includes(String(input.state)))changed();
    const updated=await db.query(`UPDATE city_crm.office_events SET state='deleted'
      WHERE organization_id=$1 AND kind='invoice' AND target=$2 AND state=$3`,[org,id,input.state]);
    if(!updated.rowCount)changed();
    await record(kind,id,'Τιμολόγηση · '+title);
    return;
  }
  if(p.nexi)throw new CityAccessError(409,'Οι πληρωμές Nexi δεν διαγράφονται.');
  if(input.confirmReversal!==true || input.paidCents!==p.amount)changed();
  const {rows:queue}=await db.query(`
    SELECT q.id, q.lease_until>now() AS sending FROM city_crm.financial_email_queue q
    JOIN city_crm.financial_documents d ON d.organization_id=q.organization_id AND d.id=q.document_id
    WHERE q.organization_id=$1 AND d.payment_id=$2 AND q.finished_as IS NULL
    ORDER BY q.id FOR UPDATE OF q`,[org,id]);
  if(queue.some(row=>row.sending))throw new CityAccessError(409,'Γίνεται αποστολή απόδειξης. Δοκίμασε ξανά μόλις ολοκληρωθεί.');
  if(queue.length)await db.query(`
    UPDATE city_crm.financial_email_queue SET finished_as='suppressed',last_error='payment_reversed'
    WHERE organization_id=$1 AND id=ANY($2::uuid[])`,[org,queue.map(row=>row.id)]);
  await applyFinancialAction(db,org,p.actor,randomUUID(),{
    action:'reverse',clientId:client,paymentId:id,reason,receivedOn:p.today,
  });
  const {rows:[proof]}=await db.query(`
    SELECT id FROM city_crm.financial_bank_submissions WHERE organization_id=$1 AND payment_id=$2`,[org,id]);
  if(proof)await record('deposit',proof.id,'Κατάθεση · '+title);
  await record(kind,id,'Είσπραξη · '+title);
}

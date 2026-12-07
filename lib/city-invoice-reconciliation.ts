import 'server-only';
import type { PoolClient } from 'pg';
import { assertReceiptIdentity, readInvoiceReceipts, type ReceiptClaim } from './city-invoice-receipts';
import { receivedCents } from './city-receipt-amounts';
import { CityAccessError } from './city-tenant';

const remainingCents = `p.amount_cents-COALESCE((SELECT sum(a.amount_cents)
  FROM city_crm.financial_invoice_allocations a
  WHERE a.organization_id=p.organization_id AND a.payment_id=p.id AND a.voided_at IS NULL),0)`;
const eligiblePayment = `p.currency='EUR' AND p.reversed_payment_id IS NULL
  AND NOT EXISTS (SELECT 1 FROM city_crm.financial_payments x
    WHERE x.organization_id=p.organization_id AND x.reversed_payment_id=p.id)`;

export async function availableInvoicePayments(db:PoolClient,org:string,claim:ReceiptClaim) {
  await assertReceiptIdentity(db,org,claim);
  const {rows} = await db.query<{id:string; received_on:string; amount_cents:string; available_cents:string; reference:string}>(`
    SELECT p.id,p.received_on::text,p.amount_cents::text,(${remainingCents})::text AS available_cents,p.reference
    FROM city_crm.financial_payments p WHERE p.organization_id=$1 AND p.client_id=$2 AND ${eligiblePayment}
      AND (${remainingCents})>0
    ORDER BY p.received_on DESC,p.created_at DESC,p.id LIMIT 100
  `,[org,claim.clientId]);
  return rows;
}

export async function recordInvoiceAllocation(db:PoolClient,org:string,user:string,claim:ReceiptClaim,id:string,paymentId:string,amount:bigint) {
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[org+':financial:client:'+claim.clientId]);
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[org+':receipt:'+claim.mark]);
  await assertReceiptIdentity(db,org,claim);
  const {rows:[prior]} = await db.query<{payment_id:string;client_id:string;invoice_mark:string;amount_cents:string}>(`
    SELECT payment_id,client_id,invoice_mark,amount_cents::text
    FROM city_crm.financial_invoice_allocations WHERE organization_id=$1 AND id=$2
  `,[org,id]);
  if (prior) {
    if (prior.payment_id!==paymentId||prior.client_id!==claim.clientId||prior.invoice_mark!==claim.mark||prior.amount_cents!==String(amount))
      throw new CityAccessError(409,'Η ίδια αίτηση έχει ήδη καταχωριστεί με άλλα στοιχεία.');
    return;
  }
  const {rows:[payment]} = await db.query<{available:string}>(`
    SELECT (${remainingCents})::text AS available FROM city_crm.financial_payments p
    WHERE p.organization_id=$1 AND p.client_id=$2 AND p.id=$3 AND ${eligiblePayment}
  `,[org,claim.clientId,paymentId]);
  if (!payment || BigInt(payment.available)<amount)
    throw new CityAccessError(409,'Η είσπραξη δεν έχει αρκετό διαθέσιμο ποσό για αντιστοίχιση.');
  const applied = receivedCents(await readInvoiceReceipts(db,org,[claim.mark]));
  if (applied+amount>BigInt(claim.grossCents))
    throw new CityAccessError(409,'Το ποσό υπερβαίνει το διαθέσιμο υπόλοιπο του τιμολογίου.');
  await db.query(`
    INSERT INTO city_crm.financial_invoice_allocations (organization_id,client_id,payment_id,id,invoice_mark,amount_cents,created_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7)
  `,[org,claim.clientId,paymentId,id,claim.mark,String(amount),user]);
}

export async function unlinkInvoiceAllocation(db:PoolClient,org:string,user:string,mark:string,id:string,reason:string) {
  const {rows:[row]} = await db.query<{client_id:string}>(
    'SELECT client_id FROM city_crm.financial_invoice_allocations WHERE organization_id=$1 AND id=$2 AND invoice_mark=$3',[org,id,mark]);
  if (!row) throw new CityAccessError(404,'Η αντιστοίχιση δεν βρέθηκε.');
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[org+':financial:client:'+row.client_id]);
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[org+':receipt:'+mark]);
  await db.query(`
    UPDATE city_crm.financial_invoice_allocations SET voided_at=now(),voided_by=$3,void_reason=$4
    WHERE organization_id=$1 AND id=$2 AND voided_at IS NULL
  `,[org,id,user,reason]);
}

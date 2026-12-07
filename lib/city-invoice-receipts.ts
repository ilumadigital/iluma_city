import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { InvoiceReceipt } from './city-receipt-amounts';

type ReceiptClaim = { mark: string; clientId: string; country: string; vat: string; issuer: string; grossCents: string };

function signature(org: string, user: string, body: string) {
  const key = process.env.BETTER_AUTH_SECRET;
  if (!key || key.length<32) throw new Error('RECEIPT_SIGNING_UNAVAILABLE');
  return createHmac('sha256',key).update(JSON.stringify(['city-invoice-receipt:v1',org,user,body])).digest();
}

export function receiptToken(org: string, user: string, claim: ReceiptClaim) {
  const body = Buffer.from(JSON.stringify({...claim,expires:Date.now()+15*60*1000})).toString('base64url');
  return body+'.'+signature(org,user,body).toString('base64url');
}

export function verifyReceiptToken(org: string, user: string, token: string) {
  if (!/^[\w-]{1,950}\.[\w-]{43}$/.test(token)) return null;
  const [body,mac] = token.split('.');
  const provided = Buffer.from(mac,'base64url');
  if (provided.length!==32 || !timingSafeEqual(provided,signature(org,user,body))) return null;
  const claim = JSON.parse(Buffer.from(body,'base64url').toString('utf8')) as ReceiptClaim & {expires:number};
  return claim.expires>=Date.now()?claim:null;
}

export async function readInvoiceReceipts(db: PoolClient, org: string, marks: string[]) {
  const {rows} = await db.query<InvoiceReceipt & {invoice_mark:string;client_id:string}>(
    'SELECT invoice_mark,client_id,id,amount_cents::text AS cents,received_on::text AS received_on, ' +
    '(voided_at IS NOT NULL) AS voided FROM city_crm.invoice_receipts ' +
    'WHERE organization_id=$1 AND invoice_mark=ANY($2::text[]) ORDER BY received_on DESC,created_at DESC,id',
    [org,marks]
  );
  return rows;
}

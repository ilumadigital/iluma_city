import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { InvoiceReceipt } from './city-receipt-amounts';
import { CityAccessError } from './city-tenant';
import { decryptMydataCredentials } from './city-settings-crypto';

// grossCents is the collectible amount after confirmed credits.
export type ReceiptClaim = { archiveAt?:string|null; mark: string; clientId: string; country: string; vat: string; issuer: string; grossCents: string };

function signature(org: string, user: string, body: string) {
  const key = process.env.BETTER_AUTH_SECRET;
  if (!key || key.length<32) throw new Error('RECEIPT_SIGNING_UNAVAILABLE');
  return createHmac('sha256',key).update(JSON.stringify(['city-invoice-receipt:v2',org,user,body])).digest();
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

const receiptColumns = `invoice_mark,client_id,id,amount_cents::text AS cents,
  received_on::text AS received_on,voided,batch_id,financial_payment_id`;
type StoredInvoiceReceipt = InvoiceReceipt & {invoice_mark:string;client_id:string};
const receiptProjection = (where: string) => `
  SELECT ${receiptColumns}
  FROM (
    SELECT e.invoice_mark,e.client_id,e.id,e.amount_cents,e.received_on,e.created_at,
      e.voided_at IS NOT NULL AS voided,e.batch_id,NULL::uuid AS financial_payment_id
    FROM city_crm.invoice_receipts e WHERE e.organization_id=$1 AND ${where}
    UNION ALL
    SELECT e.invoice_mark,e.client_id,e.id,e.amount_cents,p.received_on,e.created_at,
      e.voided_at IS NOT NULL OR EXISTS (SELECT 1 FROM city_crm.financial_payments x
        WHERE x.organization_id=e.organization_id AND x.reversed_payment_id=e.payment_id),
      NULL::uuid,e.payment_id
    FROM city_crm.financial_invoice_allocations e
    JOIN city_crm.financial_payments p ON p.organization_id=e.organization_id AND p.id=e.payment_id
    WHERE e.organization_id=$1 AND ${where}
  ) receipts
  ORDER BY received_on DESC,created_at DESC,id
`;

export async function readInvoiceReceipts(db: PoolClient, org: string, marks: string[]) {
  const {rows} = await db.query<StoredInvoiceReceipt>(receiptProjection('e.invoice_mark=ANY($2::text[])'),[org,marks]);
  return rows;
}

export async function readClientReceipts(db: PoolClient, org: string, clientId: string) {
  const {rows} = await db.query<StoredInvoiceReceipt>(receiptProjection('e.client_id=$2'),[org,clientId]);
  return rows;
}

export async function assertReceiptIdentity(db: PoolClient, org: string, claim: ReceiptClaim) {
  const {rows:[current]}=await db.query<{encrypted_payload:string}>(
    "SELECT encrypted_payload FROM city_crm.integration_credentials WHERE organization_id=$1 AND provider='mydata'",
    [org]
  );
  if (!current || decryptMydataCredentials(org,current.encrypted_payload).issuerVat!==claim.issuer)
    throw new CityAccessError(409,'Άλλαξε το ΑΦΜ εκδότη. Ανανέωσε τα παραστατικά.');
  // A new local publication may have introduced a cancellation or a credit since preview.
  // A failed refresh (including HTTP 429) leaves the published generation unchanged.
  if(claim.archiveAt!==undefined){
    const {rows:[version]}=await db.query<{captured_at:Date|null}>(`
      SELECT a.captured_at FROM city_crm.mydata_archive a
      JOIN city_crm.integration_credentials c ON c.organization_id=a.organization_id
        AND c.provider='mydata' AND c.updated_at=a.credentials_at
      WHERE a.organization_id=$1 FOR SHARE OF a`,[org]);
    if((version?.captured_at?.toISOString()??null)!==claim.archiveAt)
      throw new CityAccessError(409,'Τα παραστατικά ενημερώθηκαν. Έλεγξε ξανά το υπόλοιπο πριν την αντιστοίχιση.');
  }
  const customer=await db.query(
    'SELECT 1 FROM city_crm.client_billing_profiles b JOIN city_crm.clients c ON ' +
    'c.organization_id=b.organization_id AND c.id=b.client_id WHERE b.organization_id=$1 AND ' +
    'b.client_id=$2 AND b.vat_country=$3 AND b.vat_number=$4 AND c.deleted_at IS NULL',
    [org,claim.clientId,claim.country,claim.vat]
  );
  if (!customer.rowCount) throw new CityAccessError(409,'Ο πελάτης ή το ΑΦΜ τιμολόγησης άλλαξε.');
}

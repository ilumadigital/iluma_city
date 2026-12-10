import 'server-only';

import type { PoolClient } from 'pg';
import { renderFinancialPdf } from './city-financial-documents';
import { sendFinancialEmail, testPaymentLinkConfig } from './city-financial-mail';
import { verifyNexiSandboxCapture } from './city-nexi-sandbox';
import type { PaymentRequestView } from './city-payment-links';
import { CityAccessError } from './city-tenant';

type ReceiptConfig = NonNullable<ReturnType<typeof testPaymentLinkConfig>>;

async function lockReceipt(db:PoolClient, orderId:string) {
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['nexi-sandbox-receipt:'+orderId]);
}

export async function prepareNexiSandboxReceipt(db:PoolClient, org:string, request:PaymentRequestView,
  orderId:string, cents:number, config:ReceiptConfig, verify=verifyNexiSandboxCapture) {
  await lockReceipt(db,orderId);
  const existing=await db.query(
    'SELECT 1 FROM city_crm.nexi_sandbox_receipts WHERE organization_id=$1 AND order_id=$2',[org,orderId]);
  if (existing.rowCount) return true;

  const capture=await verify(orderId,cents);
  if (!capture) return false;
  const settings=request.snapshot.settings;
  const pdf=await renderFinancialPdf({
    id:request.id,number:'TEST-'+orderId,kind:'collection_receipt',pdf:null,
    snapshot:{
      ...request.snapshot, clientName:'Δοκιμαστικός πελάτης',clientDetails:'',customerEmail:null,
      projectTitle:'Nexi Sandbox',itemLabel:'Δοκιμαστική είσπραξη',itemDescription:'',
      dueOn:null,receivedOn:new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Athens'}).format(new Date(capture.capturedAt)),
      issuedAt:capture.capturedAt,method:'Κάρτα Nexi Sandbox',transactionReference:capture.operationId,
      currency:'EUR',amountCents:String(cents),netCents:null,vatCents:null,
      settings:{...settings,issuerDetails:'',issuerAddress:'',issuerCity:'',issuerPostalCode:'',issuerCountry:'',
        issuerVat:'',issuerTaxOffice:'',issuerRegistry:'',issuerPhone:'',issuerEmail:'',issuerAccountingEmail:'',
        footer:'',receiptTitle:'Δοκιμαστική απόδειξη είσπραξης',
        legal:'Δοκιμή Nexi Sandbox. Δεν αποτελεί παραστατικό ή πραγματική είσπραξη.'}
    }
  });
  await db.query(`
    INSERT INTO city_crm.nexi_sandbox_receipts
      (organization_id,order_id,document_id,amount_cents,operation_id,recipient,from_address,pdf)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
  `,[org,orderId,request.id,cents,capture.operationId,config.recipient,config.from,pdf]);
  return true;
}

export async function deliverNexiSandboxReceipt(db:PoolClient, org:string, orderId:string,
  config:ReceiptConfig, send:typeof fetch=fetch) {
  await lockReceipt(db,orderId);
  const {rows:[receipt]}=await db.query<{
    recipient:string; from_address:string; pdf:Buffer; sent_at:Date|null; retry_available:boolean;
  }>(`
    SELECT recipient,from_address,pdf,sent_at,
      first_attempt_at>now()-interval '23 hours' AS retry_available
    FROM city_crm.nexi_sandbox_receipts WHERE organization_id=$1 AND order_id=$2
  `,[org,orderId]);
  if (!receipt) throw new CityAccessError(404,'Δεν βρέθηκε δοκιμαστική απόδειξη.');
  if (receipt.sent_at) return {recipient:receipt.recipient,alreadySent:true};
  if (receipt.recipient!==config.recipient || receipt.from_address!==config.from) {
    throw new CityAccessError(409,'Οι ρυθμίσεις αποστολής άλλαξαν μετά την έκδοση της δοκιμαστικής απόδειξης.');
  }
  if (!receipt.retry_available) {
    throw new CityAccessError(409,'Έληξε το χρονικό περιθώριο ασφαλούς επανάληψης της αποστολής.');
  }

  const result=await sendFinancialEmail(org,{
    jobId:'nexi-sandbox-receipt-'+orderId,kind:'collection_receipt',pdf:receipt.pdf,
    envelope:{
      from:receipt.from_address,to:[receipt.recipient],
      subject:'[CITY TEST] Δοκιμαστική απόδειξη είσπραξης',
      text:'Η Nexi επιβεβαίωσε την είσπραξη στο Sandbox. Επισυνάπτεται η δοκιμαστική απόδειξη.',
      html:'<p>Η Nexi επιβεβαίωσε την είσπραξη στο Sandbox. Επισυνάπτεται η δοκιμαστική απόδειξη.</p>'
    }
  },config.apiKey,send);
  if (!result.ok) throw new CityAccessError(502,'Η δοκιμαστική απόδειξη αποθηκεύτηκε. Η αποστολή μπορεί να επαναληφθεί.');
  await db.query(`
    UPDATE city_crm.nexi_sandbox_receipts SET sent_at=now(),provider_id=$3
    WHERE organization_id=$1 AND order_id=$2
  `,[org,orderId,result.providerId]);
  return {recipient:receipt.recipient,alreadySent:false};
}

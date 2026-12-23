import { lockPaymentChoice } from './city-payment-links';
import 'server-only';
import { isOldDeposit } from './city-deposit-date';
import { createHash } from 'node:crypto';
import { createConnection } from 'node:net';
import { PDFDocument } from 'pdf-lib';
import type { PoolClient } from 'pg';
import { applyFinancialAction } from './city-financial-db';
import { financialAmount, financialEmail, financialCurrency, financialDate, financialId, financialText, FinancialInputError,
  type FinancialCurrency } from './city-financial-fields';
import { readPublicRequest } from './city-payment-links';
import { CityAccessError } from './city-tenant';

export const bankMaxBytes = 4*1024*1024;
type BankAccount = {id:string;name:string;beneficiary:string;iban:string;bic:string;currency:FinancialCurrency;
  instructions:string;display_order:number;active:boolean};
const bankFields = 'id,name,beneficiary,iban,bic,currency,instructions,display_order,active';

function bankScannerSocket() {
  const socket = process.env.CITY_FINANCIAL_CLAMD_SOCKET;
  return socket && /^\/run\/clamav\/[a-zA-Z0-9_.-]+\.sock$/.test(socket) ? socket : null;
}

export function bankUploadEnabled() {
  if (process.env.CITY_FINANCIAL_CLAMD_SOCKET && !bankScannerSocket()) return false;
  const flag=process.env.CITY_FINANCIAL_BANK_UPLOAD_ENABLED;
  return flag===undefined ? Boolean(bankScannerSocket()) : flag==='true';
}

// Check the local daemon without reading a receipt or returning its socket path.
export async function scannerStatus() {
  const socket = bankScannerSocket();
  if (!socket) return process.env.CITY_FINANCIAL_CLAMD_SOCKET ? 'invalid' : 'unset';
  if (!bankUploadEnabled()) return 'disabled';
  return new Promise<'responding' | 'unavailable'>((resolve) => {
    const client = createConnection(socket);
    const stop = (ok: boolean) => {
      clearTimeout(timer);
      client.destroy();
      resolve(ok ? 'responding' : 'unavailable');
    };
    const timer = setTimeout(() => stop(false), 1200);
    let response = '';
    client.once('connect', () => client.write('zPING\0'));
    client.on('data', (part) => {
      response += part.toString('utf8');
      if (response.includes('\0') || response.length > 16) stop(response === 'PONG\0');
    });
    client.once('error', () => stop(false));
    client.once('close', () => stop(false));
  });
}

export async function bankAccounts(db:PoolClient,org:string,currency:FinancialCurrency|null=null) {
  const {rows} = await db.query<BankAccount>(`
    SELECT ${bankFields} FROM city_crm.financial_bank_accounts
    WHERE organization_id=$1 AND ($2::text IS NULL OR currency=$2 AND active)
    ORDER BY display_order,name,id LIMIT 200
  `,[org,currency]);
  return rows;
}

function checkIban(iban:string) {
  if (!/^[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}$/.test(iban)) return false;
  const rearranged = (iban.slice(4)+iban.slice(0,4)).replace(/[A-Z]/g,char=>String(char.charCodeAt(0)-55));
  return BigInt(rearranged)%BigInt(97)===BigInt(1);
}

export async function saveBankAccount(db:PoolClient,org:string,raw:Record<string,unknown>) {
  if (raw.action==='toggle') {
    const id = financialId(raw.id);
    if (typeof raw.active!=='boolean') throw new FinancialInputError('Μη έγκυρη κατάσταση λογαριασμού.');
    if (!(await db.query('UPDATE city_crm.financial_bank_accounts SET active=$3 WHERE organization_id=$1 AND id=$2',
      [org,id,raw.active])).rowCount) throw new CityAccessError(404,'Ο λογαριασμός δεν βρέθηκε.');
    return;
  }
  if (raw.action!=='create') throw new FinancialInputError('Μη έγκυρη ενέργεια.');
  const name = financialText(raw.name,120,'Τράπεζα',true);
  const beneficiary = financialText(raw.beneficiary,160,'Δικαιούχος',true);
  const iban = financialText(raw.iban,50,'IBAN',true).replace(/\s/g,'').toUpperCase();
  const bic = financialText(raw.bic,11,'BIC').toUpperCase();
  if (!checkIban(iban)||bic&&!/^[A-Z]{6}[A-Z0-9]{2}(?:[A-Z0-9]{3})?$/.test(bic))
    throw new FinancialInputError('Έλεγξε το IBAN και το BIC.');
  const currency = financialCurrency(raw.currency);
  const instructions = financialText(raw.instructions,1000,'Οδηγίες');
  const order = Number(raw.order??0);
  if (!Number.isInteger(order)||order<0||order>9999) throw new FinancialInputError('Έλεγξε τη σειρά εμφάνισης.');
  if (!(await db.query(`
    INSERT INTO city_crm.financial_bank_accounts (organization_id,name,beneficiary,iban,bic,currency,instructions,display_order)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (organization_id,iban,currency) DO NOTHING
  `,[org,name,beneficiary,iban,bic,currency,instructions,order])).rowCount)
    throw new CityAccessError(409,'Υπάρχει λογαριασμός με αυτό το IBAN και νόμισμα.');
}

async function scanWithClamAV(bytes:Buffer,path:string) {
  const reply = await new Promise<string>((resolve,reject)=>{
    const socket = createConnection(path);
    let response = '';
    socket.setTimeout(8000);
    socket.once('connect',()=>{
      const size = Buffer.alloc(4);
      size.writeUInt32BE(bytes.length);
      socket.write(Buffer.concat([Buffer.from('zINSTREAM\0'),size,bytes,Buffer.alloc(4)]));
    });
    socket.on('data',data=>{
      response += data.toString('utf8');
      if (response.length>1024) socket.destroy(new Error('Invalid scanner response'));
      if (response.includes('\0')) {resolve(response.slice(0,response.indexOf('\0')));socket.destroy();}
    });
    socket.once('timeout',()=>socket.destroy(new Error('Scanner timeout')));
    socket.once('error',reject);
    socket.once('close',()=>reject(new Error('Scanner unavailable')));
  }).catch(()=>{throw new CityAccessError(503,'Ο έλεγχος του αρχείου δεν είναι διαθέσιμος. Δοκιμάστε ξανά.');});
  if (reply.endsWith(' FOUND')) throw new FinancialInputError('Το PDF απορρίφθηκε από τον έλεγχο αρχείων.');
  if (reply!=='stream: OK') throw new CityAccessError(503,'Ο έλεγχος του αρχείου δεν ολοκληρώθηκε.');
}

export async function validatedBankPdf(file:FormDataEntryValue|null) {
  if (!bankUploadEnabled()) throw new CityAccessError(503,'Η μεταφόρτωση καταθετηρίου είναι προσωρινά ανενεργή.');
  return validatePrivatePdf(file);
}

export async function validatePrivatePdf(file:FormDataEntryValue|null) {
  if(process.env.CITY_FINANCIAL_CLAMD_SOCKET&&!bankScannerSocket())
    throw new CityAccessError(503,'Ο έλεγχος PDF δεν είναι διαθέσιμος.');
  if (!(file instanceof File) || file.type!=='application/pdf' || file.size<8 || file.size>bankMaxBytes)
    throw new FinancialInputError('Επίλεξε αρχείο PDF έως 4 MB.');
  const bytes = Buffer.from(await file.arrayBuffer());
  if (!bytes.subarray(0,5).equals(Buffer.from('%PDF-')) || !bytes.subarray(-1024).toString('latin1').trimEnd().endsWith('%%EOF'))
    throw new FinancialInputError('Το αρχείο δεν είναι έγκυρο PDF.');
  const scanner=bankScannerSocket();
  if (scanner) await scanWithClamAV(bytes,scanner);
  try {
    const pdf = await PDFDocument.load(bytes,{throwOnInvalidObject:true});
    const pages = pdf.getPageCount();
    if (pages<1||pages>10) throw new Error('Unsupported number of pages');
  } catch {
    throw new FinancialInputError('Χρησιμοποίησε ένα μη κρυπτογραφημένο PDF έως 10 σελίδες.');
  }
  return bytes;
}

export async function submitBankTransfer(db:PoolClient,org:string,nonce:string,fields:FormData,bytes:Buffer) {
  const bankId = financialId(fields.get('bank'));
  const declared = String(financialAmount(fields.get('amount'),'Δηλωθέν ποσό'));
  const date = financialDate(fields.get('date'),'Κατάθεση');
  const depositor = financialText(fields.get('depositor'),160,'Καταθέτης');
  const notes = financialText(fields.get('notes'),1000,'Σημειώσεις');
  const request = await readPublicRequest(db,org,nonce);
  if (!request) throw new CityAccessError(404,'Ο σύνδεσμος δεν είναι διαθέσιμος.');
  if ((await lockPaymentChoice(db,org,request.requestId)).card)
      throw new CityAccessError(409,'Εκκρεμεί συναλλαγή με κάρτα. Ελέγξτε την κατάστασή της πριν υποβάλετε καταθετήριο.');
  const current = await readPublicRequest(db,org,nonce);
  if (!current) throw new CityAccessError(404,'Ο σύνδεσμος δεν είναι διαθέσιμος.');
  if (BigInt(current.paidCents)>=BigInt(current.snapshot.amountCents)) throw new CityAccessError(409,'Το αίτημα έχει εξοφληθεί.');
  const bank = (await bankAccounts(db,org,current.snapshot.currency)).find(row=>row.id===bankId);
  if (!bank) throw new CityAccessError(409,'Ο λογαριασμός δεν είναι διαθέσιμος.');
  const digest = createHash('sha256').update(bytes).digest('hex');
  const {rowCount} = await db.query(`
    INSERT INTO city_crm.financial_bank_submissions (organization_id,request_id,bank_id,bank_snapshot,sha256,pdf,
      declared_cents,deposited_on,depositor,notes)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT DO NOTHING
  `,[org,current.requestId,bankId,JSON.stringify(bank),digest,bytes,declared,date,depositor,notes]);
  return {created:Boolean(rowCount)};
}

type Submission = {
  id:string;client_id:string;client_name:string;receivable_id:string;label:string;project_title:string;
  currency:FinancialCurrency;bank_name:string;declared_cents:string|null;deposited_on:string|null;depositor:string;
  notes:string;state:'pending'|'confirmed'|'rejected';created_at:string;reviewed_at:string|null;reviewed_by:string|null;
  confirmed_cents:string|null;received_on:string|null;reversed:boolean;
  recipient_email:string|null;review_note:string|null;payment_id:string|null;receipt_id:string|null;receipt_email_status:string|null;
};

const submissionSelect = `
  SELECT s.id,paid.amount_cents::text AS confirmed_cents,paid.received_on::text AS received_on,
    EXISTS (SELECT 1 FROM city_crm.financial_payments v WHERE v.organization_id=s.organization_id AND v.reversed_payment_id=s.payment_id) AS reversed,
    r.client_id,c.name AS client_name,COALESCE(a.recipient_email,c.email) AS recipient_email,r.id AS receivable_id,r.label,a.title AS project_title,r.currency,
    s.bank_snapshot->>'name' AS bank_name,s.declared_cents::text,s.deposited_on::text,s.depositor,s.notes,
    s.state,s.created_at,s.reviewed_at,s.reviewed_by,s.review_note,s.payment_id,
    d.id AS receipt_id,CASE WHEN mail.id IS NOT NULL THEN coalesce(mail.finished_as,'queued') END AS receipt_email_status
  FROM city_crm.financial_bank_submissions s
  JOIN city_crm.financial_payment_requests q ON q.organization_id=s.organization_id AND q.id=s.request_id
  JOIN city_crm.financial_receivables r ON r.organization_id=q.organization_id AND r.id=q.receivable_id
  JOIN city_crm.financial_agreements a ON a.organization_id=r.organization_id AND a.id=r.agreement_id
  JOIN city_crm.clients c ON c.organization_id=r.organization_id AND c.id=r.client_id
  LEFT JOIN city_crm.financial_payments paid ON paid.organization_id=s.organization_id AND paid.id=s.payment_id
  LEFT JOIN city_crm.financial_documents d ON d.organization_id=s.organization_id AND d.payment_id=s.payment_id
  LEFT JOIN city_crm.financial_email_queue mail ON mail.organization_id=d.organization_id AND mail.document_id=d.id AND mail.schedule_key='initial'
  WHERE s.organization_id=$1
`;

export async function listBankSubmissions(db:PoolClient,org:string,offset:number) {
  const {rows} = await db.query<Submission>(submissionSelect+
    " ORDER BY (s.state='pending') DESC,s.created_at DESC,s.id DESC LIMIT 31 OFFSET $2",[org,offset]);
  return {submissions:rows.slice(0,30),more:rows.length>30};
}

export async function reviewBankSubmission(db:PoolClient,org:string,user:string,raw:Record<string,unknown>) {
  const id = financialId(raw.id);
  if (raw.action!=='confirm'&&raw.action!=='reject') throw new FinancialInputError('Μη έγκυρη ενέργεια.');
  const {rows:[current]} = await db.query<Submission>(submissionSelect+' AND s.id=$2',[org,id]);
  if (!current) throw new CityAccessError(404,'Το καταθετήριο δεν βρέθηκε.');
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[org+':financial:client:'+current.client_id]);
  const {rows:[submission]} = await db.query<Submission>(submissionSelect+' AND s.id=$2',[org,id]);
  if (!submission || submission.state!=='pending') throw new CityAccessError(409,'Το καταθετήριο έχει ήδη ελεγχθεί.');
  const note = financialText(raw.note,1000,'Σημείωση ελέγχου',raw.action==='reject');
  let paymentId = null;
  let oldDeposit = false;
  if (raw.action==='confirm') {
    const receivedOn=financialDate(raw.receivedOn,'Είσπραξη',true)!;
    oldDeposit=isOldDeposit(receivedOn,submission.deposited_on);
    const result = await applyFinancialAction(db,org,user,id,{
      action:'collect',clientId:submission.client_id,receivableId:submission.receivable_id,
      currency:submission.currency,method:'bank_transfer',
      ...(raw.sendReceipt===true&&!oldDeposit&&raw.deliveryEmail!==undefined
        ? {deliveryEmail:financialEmail(raw.deliveryEmail,true)!} : {}),
      receivedOn,
      amountCents:String(financialAmount(raw.amount,'Πραγματικό ποσό')),
      reference:financialText(raw.reference,160,'Αναφορά'),notes:note,sendReceipt:raw.sendReceipt===true && !oldDeposit
    }) as {paymentId:string;documentId:string;oldDeposit?:boolean};
    oldDeposit ||= Boolean(result.oldDeposit);
    if (raw.sendReceipt===true && !oldDeposit) {
      const email=await db.query(`
        SELECT 1 FROM city_crm.financial_email_queue
        WHERE organization_id=$1 AND document_id=$2 AND schedule_key='initial'
      `,[org,result.documentId]);
      if (!email.rowCount) throw new CityAccessError(409,'Συμπλήρωσε email παραλήπτη στη συμφωνία ή στην καρτέλα πελάτη.');
    }
    paymentId=result.paymentId;
  }
  await db.query(`
    UPDATE city_crm.financial_bank_submissions
    SET state=$3,reviewed_at=now(),reviewed_by=$4,review_note=$5,payment_id=$6
    WHERE organization_id=$1 AND id=$2
  `,[org,id,paymentId?'confirmed':'rejected',user,note,paymentId]);
  return {paymentId,oldDeposit};
}

export async function getBankPdf(db:PoolClient,org:string,user:string,id:string) {
  const {rows:[row]} = await db.query<{pdf:Buffer|null}>(
    'SELECT pdf FROM city_crm.financial_bank_submissions WHERE organization_id=$1 AND id=$2',[org,id]);
  if (!row?.pdf) return null;
  await db.query('INSERT INTO city_crm.financial_bank_file_views (organization_id,submission_id,actor) VALUES ($1,$2,$3)',
    [org,id,user]);
  return new Response(new Uint8Array(row.pdf),{headers:{
    'Content-Type':'application/pdf','Cache-Control':'private, no-store',
    'Content-Disposition':'attachment; filename="bank-transfer.pdf"','X-Content-Type-Options':'nosniff'
  }});
}

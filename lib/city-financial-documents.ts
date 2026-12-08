import 'server-only';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { PoolClient } from 'pg';
import PDFDocument from 'pdfkit';
import { FinancialInputError, financialText, type FinancialCurrency } from './city-financial-fields';

const defaults = {
  issuer: 'ILUMA Digital',
  issuerDetails: '',
  footer: 'Το παρόν έγγραφο αφορά την οικονομική διαχείριση.',
  legal: 'Δεν αποτελεί φορολογικό παραστατικό.',
  proformaTitle: 'Προτιμολόγιο',
  receiptTitle: 'Απόδειξη είσπραξης',
  proformaPrefix: 'PI',
  receiptPrefix: 'REC'
};

type Configuration = typeof defaults;
type Kind = 'proforma' | 'collection_receipt';
export type DocumentFields = {
  clientName: string;
  clientDetails: string;
  projectTitle: string;
  itemLabel: string;
  itemDescription: string;
  dueOn: string | null;
  receivedOn: string | null;
  method: string | null;
  transactionReference: string | null;
  currency: FinancialCurrency;
  amountCents: string;
  netCents: string | null;
  vatCents: string | null;
};
export type DocumentSnapshot = DocumentFields & {
  settings: Configuration;
  settingsVersion: number;
  issuedAt: string;
};
export type FinancialDocument = { id: string; kind: Kind; number: string; snapshot: DocumentSnapshot; pdf: Buffer | null };

const localMoney = (cents: string,currency: FinancialCurrency) =>
  new Intl.NumberFormat('el-GR',{style:'currency',currency}).format(Number(cents)/100);
const dateLabel = (iso: string) => iso.slice(0,10).split('-').reverse().join('/');
const methods: Record<string,string> = {bank_transfer:'Τραπεζική μεταφορά',cash:'Μετρητά',other:'Άλλος τρόπος'};

export async function readDocumentSettings(db: PoolClient, org: string) {
  const {rows:[row]} = await db.query<{version:number;configuration:Configuration}>(
    'SELECT version,configuration FROM city_crm.financial_document_settings WHERE organization_id=$1',[org]);
  return {version:row?.version??0,configuration:row?.configuration??defaults};
}

export function documentSettingsInput(value: Record<string,unknown>): Configuration {
  const fields: Configuration = {
    issuer:financialText(value.issuer,160,'Επωνυμία',true),
    issuerDetails:financialText(value.issuerDetails,600,'Στοιχεία εκδότη'),
    footer:financialText(value.footer,500,'Υποσέλιδο'),
    legal:financialText(value.legal,500,'Νομική επισήμανση',true),
    proformaTitle:financialText(value.proformaTitle,100,'Τίτλος προτιμολογίου',true),
    receiptTitle:financialText(value.receiptTitle,100,'Τίτλος απόδειξης',true),
    proformaPrefix:financialText(value.proformaPrefix,10,'Πρόθεμα προτιμολογίου',true),
    receiptPrefix:financialText(value.receiptPrefix,10,'Πρόθεμα απόδειξης',true)
  };
  if (![fields.proformaPrefix,fields.receiptPrefix].every(prefix=>/^[A-Z0-9]{1,10}$/.test(prefix)))
    throw new FinancialInputError('Χρησιμοποίησε λατινικά κεφαλαία ή αριθμούς στα προθέματα.');
  return fields;
}

export async function createDocument(db: PoolClient, org: string, clientId: string, kind: Kind, sourceId: string,
  recipient: string | null, fields: DocumentFields) {
  const settings = await readDocumentSettings(db,org);
  const source = kind==='proforma'
    ? {sequence:'city_crm.financial_proforma_number',prefix:settings.configuration.proformaPrefix, requestId:sourceId, paymentId:null}
    : {sequence:'city_crm.financial_receipt_number',prefix:settings.configuration.receiptPrefix, requestId:null, paymentId:sourceId};
  const {rows:[serial]} = await db.query<{next:string;issued:Date;year:string}>(`
    SELECT nextval($1::regclass)::text AS next, now() AS issued,
      extract(year FROM now() AT TIME ZONE 'Europe/Athens')::text AS year
  `,[source.sequence]);
  const number = source.prefix+'-'+serial.year+'-'+serial.next.padStart(6,'0');
  const snapshot: DocumentSnapshot = {...fields,settings:settings.configuration,
    settingsVersion:settings.version,issuedAt:serial.issued.toISOString()};
  const {rows:[document]} = await db.query<{id:string}>(`
    INSERT INTO city_crm.financial_documents (organization_id,client_id,kind,number,request_id,payment_id,snapshot)
    VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id
  `, [org,clientId,kind,number,source.requestId,source.paymentId,JSON.stringify(snapshot)]);
  if (recipient) await db.query(`
    INSERT INTO city_crm.financial_email_queue (organization_id,document_id,recipient) VALUES ($1,$2,$3)
  `, [org,document.id,recipient]);
  return document.id;
}

export async function getFinancialDocument(db: PoolClient,org: string,id: string) {
  const {rows:[document]} = await db.query<FinancialDocument>(`
    SELECT id,kind,number,snapshot,pdf FROM city_crm.financial_documents WHERE organization_id=$1 AND id=$2
  `,[org,id]);
  return document??null;
}

export async function renderFinancialPdf(document: FinancialDocument) {
  const {snapshot:s} = document;
  const title = document.kind==='proforma' ? s.settings.proformaTitle : s.settings.receiptTitle;
  const font = await readFile(join(process.cwd(),'node_modules/dejavu-fonts-ttf/ttf/DejaVuSans.ttf'));
  return new Promise<Buffer>((resolve,reject)=>{
    const doc = new PDFDocument({size:'A4',margin:48,
      info:{Title:title+' '+document.number,Creator:'ILUMA City',CreationDate:new Date(s.issuedAt)}});
    const chunks: Buffer[] = [];
    doc.on('data',chunk=>chunks.push(chunk));
    doc.once('error',reject);
    doc.once('end',()=>resolve(Buffer.concat(chunks)));
    doc.font(font).fontSize(20).fillColor('#202426').text(s.settings.issuer)
      .fontSize(9).fillColor('#43484d').text(s.settings.issuerDetails).moveDown(2);
    doc.fontSize(17).fillColor('#162b23').text(title).moveDown(.5);
    doc.fontSize(10).fillColor('#202426').text(document.number+' · '+dateLabel(s.issuedAt)).moveDown(1.5);
    doc.text('Πελάτης '+s.clientName);
    if (s.clientDetails) doc.text(s.clientDetails);
    if (s.projectTitle) doc.moveDown().fontSize(13).text(s.projectTitle);
    if (s.itemLabel) doc.fontSize(10).text(s.itemLabel);
    if (s.itemDescription) doc.fontSize(10).text(s.itemDescription);
    doc.fontSize(10).moveDown();
    if (s.dueOn) doc.text('Λήξη πληρωμής '+dateLabel(s.dueOn));
    if (s.receivedOn) doc.text('Ημερομηνία είσπραξης '+dateLabel(s.receivedOn));
    if (s.method) doc.text('Τρόπος '+(methods[s.method]??s.method));
    if (s.transactionReference) doc.text('Αναφορά '+s.transactionReference);
    if (s.netCents!==null && s.vatCents!==null) {
      doc.text('Καθαρή αξία '+localMoney(s.netCents,s.currency));
      doc.text('ΦΠΑ '+localMoney(s.vatCents,s.currency));
    }
    doc.moveDown().fontSize(17).fillColor('#162b23').text(localMoney(s.amountCents,s.currency));
    doc.moveDown(2).fontSize(9).fillColor('#43484d').text(s.settings.footer).text(s.settings.legal);
    doc.end();
  });
}

export async function persistDocumentPdf(db: PoolClient,org: string,document: FinancialDocument) {
  if (document.pdf) return document.pdf;
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[org+':financial:pdf:'+document.id]);
  const latest = await getFinancialDocument(db,org,document.id);
  if (latest?.pdf) return latest.pdf;
  const pdf = await renderFinancialPdf(document);
  await db.query('UPDATE city_crm.financial_documents SET pdf=$3 WHERE organization_id=$1 AND id=$2',[org,document.id,pdf]);
  return pdf;
}

export function pdfResponse(pdf: Buffer, kind: Kind, inline = false) {
  const filename = kind==='proforma'?'proforma.pdf':'collection-receipt.pdf';
  return new Response(new Uint8Array(pdf),{headers:{
    'Content-Type':'application/pdf','Cache-Control':'private, no-store',
    'Content-Disposition': (inline?'inline':'attachment')+'; filename="'+filename+'"',
    'X-Content-Type-Options':'nosniff','X-Robots-Tag':'noindex, nofollow',
    'Referrer-Policy':'no-referrer'
  }});
}

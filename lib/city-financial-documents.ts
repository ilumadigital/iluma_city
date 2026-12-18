import {reminderOffsets} from './city-recurring-fields';
import 'server-only';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { PoolClient } from 'pg';
import PDFDocument from 'pdfkit';
import { financialLogo } from './city-financial-logo';
import { statementMoney } from './city-client-statement';
import { normalizeVat } from './city-vat-fields';
import { FinancialInputError, financialText, type FinancialCurrency } from './city-financial-fields';

const defaults = {
  issuer: 'ILUMA Digital Agency',
  issuerDetails: '',
  issuerAddress: '',
  issuerCity: '',
  issuerPostalCode: '',
  issuerCountry: '',
  issuerVat: '',
  issuerTaxOffice: '',
  issuerRegistry: '',
  issuerPhone: '',
  issuerEmail: '',
  issuerAccountingEmail: '',
  footer: 'Το παρόν έγγραφο αφορά την οικονομική διαχείριση.',
  legal: 'Δεν αποτελεί φορολογικό παραστατικό.',
  proformaTitle: 'Προτιμολόγιο',
  receiptTitle: 'Απόδειξη είσπραξης',
  proformaPrefix: 'PI',
  receiptPrefix: 'REC',
  mailDomain:'',mailHosting:'',mailMonthly:'',mailRequest:'',mailReceipt:'',mailReminder:'',mailGreeting:'',mailClosing:'',mailAction:'',
  mailAgreement:'',mailAgreementSubject:'',mailAccepted:'',mailAcceptedSubject:'',
  mailDomainSubject:'',mailHostingSubject:'',mailMonthlySubject:'',
  mailRequestSubject:'',mailReceiptSubject:'',mailReminderSubject:'',
  reminderTime:'09:00',monthlySchedule:'10,5,3,0',renewalSchedule:'30,15,7,3,1,0'
};

export type DocumentConfiguration = typeof defaults;
type Configuration = DocumentConfiguration;
type DocumentBank = {name:string;iban:string;beneficiary:string;bic:string};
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
  customerEmail?:string|null;
  relatedProforma?:string|null;
  remainingCents?:string;
  banks?:DocumentBank[];
};
export type DocumentSnapshot = DocumentFields & {
  settings: Configuration;
  settingsVersion: number;
  issuedAt: string;
};
export type FinancialDocument = { id: string; kind: Kind; number: string; snapshot: DocumentSnapshot; pdf: Buffer | null };

const localMoney = (cents:string,currency:FinancialCurrency) => statementMoney(BigInt(cents),currency);
const issueDate = new Intl.DateTimeFormat('el-GR',{timeZone:'Europe/Athens',dateStyle:'short'});
const dateLabel = (iso:string) => iso.slice(0,10).split('-').reverse().join('/');
const ink='#171717';
const muted='#5e5e5e';
const rule='#e4e4e4';

export async function readDocumentBanks(db:PoolClient,org:string,currency:FinancialCurrency) {
  const {rows}=await db.query<DocumentBank>(`
    SELECT name,iban,beneficiary,bic FROM city_crm.financial_bank_accounts
    WHERE organization_id=$1 AND currency=$2 AND active=true
    ORDER BY display_order,name,id LIMIT 200
  `,[org,currency]);
  return rows;
}
const methods: Record<string,string> = {bank_transfer:'Τραπεζική μεταφορά',cash:'Μετρητά',other:'Άλλος τρόπος'};

export async function readDocumentSettings(db: PoolClient, org: string) {
  const {rows:[row]} = await db.query<{version:number;configuration:Configuration}>(
    'SELECT version,configuration FROM city_crm.financial_document_settings WHERE organization_id=$1',[org]);
  return {version:row?.version??0,configuration:{...defaults,...row?.configuration}};
}

export function documentSettingsInput(value:Record<string,unknown>,current:Configuration=defaults):Configuration {
  const optional=(key:keyof Configuration,limit:number,label:string)=>
    financialText(value[key]===undefined?current[key]:value[key],limit,label);
  const email=(key:'issuerEmail'|'issuerAccountingEmail',label:string)=>{
    const address=optional(key,254,label);
    if (address&&!/^[^\s@<>,;:?&#%]+@(?:[a-z0-9-]+\.)+[a-z0-9-]+$/i.test(address))
      throw new FinancialInputError('Έλεγξε το πεδίο «'+label+'».');
    return address;
  };
  const vat=optional('issuerVat',20,'ΑΦΜ');
  const normalizedVat=vat?normalizeVat('GR',vat):null;
  if (vat&&!normalizedVat) throw new FinancialInputError('Το ΑΦΜ εκδότη πρέπει να έχει 9 ψηφία.');
  const registry=optional('issuerRegistry',24,'Αριθμός ΓΕΜΗ').replace(/\s/g,'');
  if (registry&&!/^\d+$/.test(registry)) throw new FinancialInputError('Ο αριθμός ΓΕΜΗ πρέπει να περιέχει μόνο ψηφία.');
  const singleLine=(key:keyof Configuration,limit:number)=>{
    const text=optional(key,limit,'Κείμενο email');
    if(/[\r\n]/.test(text))throw new FinancialInputError('Το θέμα πρέπει να είναι σε μία γραμμή.');
    return text;
  };
  const time=optional('reminderTime',5,'Ώρα ειδοποίησης');
  if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(time))throw new FinancialInputError('Χρησιμοποίησε ώρα σε μορφή ΩΩ:ΛΛ.');
  const schedule=(key:'monthlySchedule'|'renewalSchedule')=>{
    const value=optional(key,39,'Πρόγραμμα υπενθυμίσεων');
    if(!value)throw new FinancialInputError('Συμπλήρωσε ημέρες ειδοποίησης.');
    return reminderOffsets(value).join(',');
  };
  const fields: Configuration = {
    reminderTime:time,monthlySchedule:schedule('monthlySchedule'),renewalSchedule:schedule('renewalSchedule'),
    mailGreeting:singleLine('mailGreeting',120),mailAction:singleLine('mailAction',80),
    mailClosing:optional('mailClosing',250,'Κλείσιμο'),
    mailDomain:optional('mailDomain',600,'Domain'),mailHosting:optional('mailHosting',600,'Hosting'),mailMonthly:optional('mailMonthly',600,'Συνδρομή'),
    mailRequest:optional('mailRequest',600,'Αίτημα'),mailReminder:optional('mailReminder',600,'Υπενθύμιση'),
    mailReceipt:optional('mailReceipt',600,'Είσπραξη'),
    mailAgreement:optional('mailAgreement',600,'Συμφωνία'),mailAgreementSubject:singleLine('mailAgreementSubject',100),
    mailAccepted:optional('mailAccepted',600,'Αποδοχή'),mailAcceptedSubject:singleLine('mailAcceptedSubject',100),
    mailDomainSubject:singleLine('mailDomainSubject',100),mailHostingSubject:singleLine('mailHostingSubject',100),mailMonthlySubject:singleLine('mailMonthlySubject',100),
    mailRequestSubject:singleLine('mailRequestSubject',100),mailReceiptSubject:singleLine('mailReceiptSubject',100),
    mailReminderSubject:singleLine('mailReminderSubject',100),
    issuer:financialText(value.issuer,160,'Επωνυμία',true),
    issuerDetails:financialText(value.issuerDetails,600,'Στοιχεία εκδότη'),
    issuerAddress:optional('issuerAddress',180,'Διεύθυνση'),
    issuerCity:optional('issuerCity',100,'Πόλη'),
    issuerPostalCode:optional('issuerPostalCode',24,'Ταχυδρομικός κώδικας'),
    issuerCountry:optional('issuerCountry',80,'Χώρα'),
    issuerVat:normalizedVat?.vat??'',
    issuerTaxOffice:optional('issuerTaxOffice',80,'ΔΟΥ'),
    issuerRegistry:registry,
    issuerPhone:optional('issuerPhone',48,'Τηλέφωνο'),
    issuerEmail:email('issuerEmail','Email'),
    issuerAccountingEmail:email('issuerAccountingEmail','Email λογιστηρίου'),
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

export function issuerContactEmail(settings:DocumentConfiguration) {
  return settings.issuerAccountingEmail||settings.issuerEmail||'accounting@iluma.gr';
}

export function issuerHeaderLines(settings:DocumentConfiguration) {
  return [
    settings.issuerAddress,
    [settings.issuerPostalCode,settings.issuerCity].filter(Boolean).join(' '),
    settings.issuerCountry,
    settings.issuerVat&&'ΑΦΜ: '+settings.issuerVat,
    settings.issuerTaxOffice&&'ΔΟΥ: '+settings.issuerTaxOffice,
    settings.issuerRegistry&&'ΓΕΜΗ: '+settings.issuerRegistry,
    settings.issuerPhone&&'Τηλ.: '+settings.issuerPhone,
    settings.issuerEmail,
    settings.issuerDetails
  ].filter(Boolean);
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
  const banks=kind==='proforma' ? await readDocumentBanks(db,org,fields.currency) : undefined;
  const snapshot: DocumentSnapshot = {...fields,banks,settings:settings.configuration,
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
  const {snapshot:s}=document;
  const proforma=document.kind==='proforma';
  const title=proforma?s.settings.proformaTitle:s.settings.receiptTitle;
  const [regular,bold]=await Promise.all(['DejaVuSans.ttf','DejaVuSans-Bold.ttf'].map(name=>
    readFile(join(process.cwd(),'node_modules/dejavu-fonts-ttf/ttf',name))));
  return new Promise<Buffer>((resolve,reject)=>{
    const doc=new PDFDocument({size:'A4',margin:48,
      info:{Title:title+' '+document.number,Creator:'ILUMA Digital Agency',CreationDate:new Date(s.issuedAt)}});
    const chunks:Buffer[]=[];
    doc.on('data',chunk=>chunks.push(chunk));
    doc.once('error',reject);
    doc.once('end',()=>resolve(Buffer.concat(chunks)));
    const left=48;
    const width=doc.page.width-left*2;
    const right=left+width;
    const money=(cents:string)=>localMoney(cents,s.currency);
    const ensure=(height:number)=>{if (doc.y+height>doc.page.height-48) doc.addPage();};
    const line=()=>{doc.moveTo(left,doc.y).lineTo(right,doc.y).strokeColor(rule).stroke();doc.y+=12;};
    const text=(value:string,size=10,color=ink,strong=false)=>
      doc.font(strong?bold:regular).fontSize(size).fillColor(color).text(value,left,doc.y,{width});
    const row=(label:string,value:string,total=false)=>{
      doc.font(total?bold:regular).fontSize(total?16:10);
      const half=width/2;
      const options={width:half-8};
      const height=Math.max(doc.heightOfString(label,options),doc.heightOfString(value,options));
      ensure(height+12);
      const y=doc.y;
      doc.fillColor(total?ink:muted).text(label,left,y,options);
      doc.fillColor(ink).text(value,left+half,y,{...options,align:'right'});
      doc.y=y+height+8;
    };

    doc.image(financialLogo,left,48,{fit:[150,64]});
    doc.font(bold).fontSize(11).fillColor(ink).text(s.settings.issuer,left+190,48,{width:width-190,align:'right'});
    const issuerLines=issuerHeaderLines(s.settings);
    if (issuerLines.length) doc.font(regular).fontSize(9).fillColor(muted)
      .text(issuerLines.join('\n'),left+190,doc.y,{width:width-190,align:'right'});
    doc.y=Math.max(doc.y+18,125);
    doc.rect(left,doc.y,38,5).fill('#d4ff00');
    doc.y+=16;
    text(title,30,ink,true);
    text(proforma?'Στοιχεία υπηρεσιών και πληρωμής.':'Επιβεβαίωση είσπραξης του παρακάτω ποσού.',10,muted);
    doc.moveDown(0.8);
    line();
    const detailsY=doc.y;
    const customerWidth=Math.round(width*0.52)-14;
    const metaWidth=width-customerWidth-26;
    doc.font(regular).fontSize(9).fillColor(muted).text('Στοιχεία πελάτη',left,detailsY,{width:customerWidth});
    doc.font(bold).fontSize(12).fillColor(ink).text(s.clientName,left,doc.y,{width:customerWidth});
    if (s.clientDetails) doc.font(regular).fontSize(9).fillColor(muted).text(s.clientDetails,left,doc.y,{width:customerWidth});
    if (s.customerEmail) doc.font(regular).fontSize(9).fillColor(muted).text(s.customerEmail,left,doc.y,{width:customerWidth});
    const customerBottom=doc.y;
    const metadata=[
      'Αριθμός εγγράφου: '+document.number,'Ημερομηνία έκδοσης: '+issueDate.format(new Date(s.issuedAt)),
      ...(s.dueOn?['Προθεσμία πληρωμής: '+dateLabel(s.dueOn)]:[]),
      ...(s.receivedOn?['Ημερομηνία είσπραξης: '+dateLabel(s.receivedOn)]:[])
    ];
    doc.font(regular).fontSize(9).fillColor(ink).text(metadata.join('\n'),right-metaWidth,detailsY,{width:metaWidth,align:'right'});
    doc.y=Math.max(doc.y,customerBottom)+10;
    line();

    const description=[s.projectTitle,s.itemLabel].filter(Boolean).join(' · ');
    if (proforma) {
      ensure(90);
      const cols=[['Α/Α',30],['Περιγραφή υπηρεσίας',width-208],['Ποσ.',32],['Τιμή μον.',73],['Σύνολο',73]] as const;
      const values=['1',description||'Υπηρεσίες','1',money(s.netCents??s.amountCents),money(s.netCents??s.amountCents)];
      const headerY=doc.y;
      let x=left;
      cols.forEach(([label,w],i)=>{
        doc.font(bold).fontSize(9).fillColor(muted).text(label,x,headerY,{width:w-4,align:i>1?'right':'left'});
        x+=w;
      });
      doc.y=headerY+22;
      const itemY=doc.y;
      let bottom=itemY;
      x=left;
      cols.forEach(([,w],i)=>{
        doc.font(regular).fontSize(10).fillColor(ink).text(values[i],x,itemY,{width:w-4,align:i>1?'right':'left'});
        bottom=Math.max(bottom,doc.y);
        x+=w;
      });
      doc.y=bottom+8;
      line();
      if (s.itemDescription) text(s.itemDescription,9,muted);
      doc.moveDown(0.5);
      if (s.netCents!=null&&s.vatCents!=null) {
        row('Καθαρή αξία',money(s.netCents));
        row('ΦΠΑ',money(s.vatCents));
      }
      row('Πληρωτέο ποσό',money(s.amountCents),true);
      if (s.banks?.length) {
        ensure(78);
        text('Τραπεζικοί λογαριασμοί',12,ink,true);
        const colWidth=width/3;
        for (let i=0;i<s.banks.length;i+=3) {
          const group=s.banks.slice(i,i+3);
          const entries=group.map(bank=>[bank.name,bank.iban,'Δικαιούχος: '+bank.beneficiary,bank.bic?'BIC: '+bank.bic:''].filter(Boolean).join('\n'));
          const opts={width:colWidth-14};
          doc.font(regular).fontSize(8);
          const height=Math.max(...entries.map(value=>doc.heightOfString(value,opts)));
          ensure(height+12);
          const y=doc.y;
          entries.forEach((value,i)=>doc.fillColor(ink).text(value,left+colWidth*i,y,opts));
          doc.y=y+height+9;
        }
        text('Αιτιολογία κατάθεσης: '+document.number,9,muted);
      }
    } else {
      ensure(100);
      text('Ποσό που εισπράχθηκε',9,muted);
      text(money(s.amountCents),31,ink,true);
      doc.moveDown(0.6);
      line();
      text('Στοιχεία είσπραξης',12,ink,true);
      if (description) row('Αιτιολογία',description);
      if (s.itemDescription) text(s.itemDescription,9,muted);
      if (s.method) row('Τρόπος πληρωμής',methods[s.method]??s.method);
      if (s.relatedProforma) row('Σχετικό προτιμολόγιο',s.relatedProforma);
      if (s.transactionReference) row('Αναφορά συναλλαγής',s.transactionReference);
      if (s.remainingCents!==undefined) row('Υπόλοιπο σχετικής οφειλής',money(s.remainingCents));
    }
    doc.font(regular).fontSize(9);
    const footerHeight=76+doc.heightOfString(s.settings.footer,{width})+doc.heightOfString(s.settings.legal,{width});
    ensure(footerHeight);
    doc.y=Math.max(doc.y+8,doc.page.height-48-footerHeight);
    line();
    text('Ευχαριστούμε για τη συνεργασία.',11,ink,true);
    text(s.settings.issuer+' · iluma.gr',9,muted);
    text('Για διευκρινίσεις: '+issuerContactEmail(s.settings),9,muted);
    if (s.settings.footer) text(s.settings.footer,9,muted);
    text(s.settings.legal,9,muted);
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

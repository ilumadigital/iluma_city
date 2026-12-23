import 'server-only';
import type {PoolClient} from 'pg';
import {createTransport} from 'nodemailer';
import {CityAccessError} from './city-tenant';
import {financialDeliveryConfig,deliverFiles} from './city-financial-mail';
import {renderBrandedFinancialEmail} from './city-financial-email-template';
import {readDocumentSettings,issuerContactEmail} from './city-financial-documents';

export async function rememberAddress(db:PoolClient,org:string,user:string,client:string,email:string,key:string){
 const {rows:[before]}=await db.query(`SELECT id,email,version FROM city_crm.clients WHERE organization_id=$1
   AND id=$2 AND deleted_at IS NULL AND nullif(trim(email),'') IS NULL FOR UPDATE`,[org,client]);
 if(!before)throw new CityAccessError(409,'Η καρτέλα άλλαξε. Έλεγξε το email.');
 const {rows:[after]}=await db.query(`UPDATE city_crm.clients SET email=$3,version=version+1,updated_at=now(),edited_at=now(),edited_by=$4
    WHERE organization_id=$1 AND id=$2 RETURNING id,email,version`,[org,client,email,user]);
 await db.query(`INSERT INTO city_crm.client_changes(organization_id,client_id,actor_user_id,action,request_payload,before_state,after_state,idempotency_key)
    VALUES ($1,$2,$3,'edit',$4,$5,$6,$7)`,[org,client,user,{email},before,after,'invoice:'+key]);
}

type Delivery={id:string;recipient:string;revision:string;target:string;subject:string;headline:string;message:string;
  sections?:{heading:string;body:string}[];files:{filename:string;content:Buffer}[]};
export async function sendCustomerFiles(db:PoolClient,org:string,d:Delivery){
 const config=financialDeliveryConfig();
 if(!config||config.mode==='test')throw new CityAccessError(409,'Η αποστολή εγγράφων δεν είναι ενεργή.');
 const {configuration:s}=await readDocumentSettings(db,org);
 const greeting=s.mailGreeting||'Καλησπέρα σας,',closing=s.mailClosing||'Ευχαριστούμε για τη συνεργασία.\nΗ ομάδα της ILUMA';
 const envelope={from:config.from,to:[d.recipient],subject:d.subject,
   text:[greeting,d.message,...(d.sections??[]).map(x=>x.heading+'\n'+x.body),closing].join('\n\n'),
   html:renderBrandedFinancialEmail({subject:d.subject,headline:d.headline,preheader:d.message,greeting,
     message:d.message,sections:d.sections,closing_note:closing,issuer_name:s.issuer,issuer_contact:issuerContactEmail(s)})};
 // Reserve the action once. On failure the transaction rolls back including the optional address change.
 const claim=await db.query(`INSERT INTO city_crm.document_deliveries(organization_id,id,target,revision,recipient)
   VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,[org,d.id,d.target,d.revision,d.recipient]);
 if(!claim.rowCount)throw new CityAccessError(409,'Η ενέργεια έχει ήδη καταχωριστεί.');
 if(config.mode==='mailpit'){
   const smtp=createTransport({host:'mailpit',port:1025,ignoreTLS:true,connectionTimeout:5000,greetingTimeout:5000,
     socketTimeout:10000,disableFileAccess:true,disableUrlAccess:true});
   await smtp.sendMail({...envelope,attachments:d.files});
 }else{
   const result=await deliverFiles(org,'documents/'+d.id,envelope,d.files,config.apiKey);
   if(!result.ok)throw new CityAccessError(502,'Δεν επιβεβαιώθηκε η αποστολή. Δοκίμασε ξανά με τα ίδια στοιχεία.');
 }
}

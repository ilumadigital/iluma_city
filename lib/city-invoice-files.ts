import 'server-only';
import type {PoolClient} from 'pg';
import {localArchive} from './city-mydata-archive';
import {decryptMydataCredentials} from './city-settings-crypto';
import {CityAccessError} from './city-tenant';
import {isIssuedBy,billingVatKey,type PeriodInvoice} from '@/lib/mydata-client-matches';
import {athensDay,recentTransmission} from './city-live-fields';

async function context(db:PoolClient,org:string,actor:string){
  const {rows:[row]}=await db.query(`SELECT encrypted_payload AS encrypted,updated_at::text AS revision
    FROM city_crm.integration_credentials WHERE organization_id=$1 AND provider='mydata'`,[org]);
  if(!row)return null;
  let issuer:string|undefined;
  try{issuer=decryptMydataCredentials(org,row.encrypted).issuerVat}
  catch{return null} // A disconnected integration must not block other navigation counters.
  return issuer?{org,actor,issuer,encrypted:row.encrypted,revision:row.revision}:null;
}

export async function invoiceAttention(db:PoolClient,org:string,user:string){
  const key=await context(db,org,user);
  if(!key)return 0;
  const today=athensDay(new Date());
  const {rows:[summary]}=await db.query(`
    SELECT (SELECT count(*)::int FROM city_crm.mydata_records r
      WHERE r.organization_id=a.organization_id AND r.credentials_at=a.credentials_at
      AND r.document->>'source'='transmitted' AND r.document->>'issuer_vat'=$3
      AND coalesce(r.document->>'issuer_country','GR')='GR' AND r.cancellation IS NULL
      AND r.issued<=$4 AND (r.issued>=($4::date-6)::text OR NOT EXISTS(
        SELECT 1 FROM city_crm.invoice_pdfs f WHERE f.organization_id=$1 AND f.issuer=$3 AND f.mark=r.mark))) AS n
    FROM city_crm.mydata_archive a WHERE organization_id=$1 AND credentials_at=$2 AND captured_at IS NOT NULL`,
    [org,key.revision,key.issuer,today]);
  if(summary)return summary.n;
  const local=await localArchive(db,key,{from:'0001-01-01',to:today});
  const files=await invoiceFiles(db,org,key.issuer,local.documents);
  return local.documents.filter(d=>d.source==='transmitted'&&isIssuedBy(d,key.issuer)&&!d.cancelled_by_mark&&
    (recentTransmission(d,today)||!files[d.mark])).length;
}

export async function invoiceFiles(db:PoolClient,org:string,issuer:string,documents:PeriodInvoice[]){
  const days=new Map(documents.filter(d=>d.source==='transmitted'&&isIssuedBy(d,issuer)&&!d.cancelled_by_mark)
    .map(d=>[d.mark,d.issue_date]));
  const marks=Array.from(days.keys());
  if(!marks.length)return {};
  const {rows}=await db.query('SELECT mark,filename,version FROM city_crm.invoice_pdfs WHERE organization_id=$1 AND issuer=$2 AND mark=ANY($3::text[])',[org,issuer,marks]);
  return Object.fromEntries(rows.map(({mark,filename,version})=>[mark,{filename,version,day:days.get(mark)!}]));
}

// Resolve the invoice in this tenant's current local cache. Never trust a browser-supplied client, VAT or PDF.
export async function invoiceContext(db:PoolClient,org:string,user:string,mark:string,day:string){
  if(!/^\d{1,20}$/.test(mark)||!/^\d{4}-\d\d-\d\d$/.test(day))throw new CityAccessError(400,'Έλεγξε το παραστατικό.');
  const key=await context(db,org,user);
  if(!key||process.env.CITY_MYDATA_READ_ENABLED!=='true')throw new CityAccessError(409,'Έλεγξε τη σύνδεση myDATA.');
  const local=await localArchive(db,key,{from:day,to:day});
  const d=local.documents.find(d=>d.mark===mark&&d.source==='transmitted'&&isIssuedBy(d,key.issuer)&&!d.cancelled_by_mark);
  if(!d)throw new CityAccessError(409,'Το παραστατικό δεν είναι διαθέσιμο. Ανανέωσε τα Έσοδα.');
  let client:{id:string;email:string|null}|undefined;
  if(d.counterpart_country&&d.counterpart_vat){
    const vat=billingVatKey(d.counterpart_country,d.counterpart_vat);
    const {rows}=await db.query(`SELECT c.id,c.email FROM city_crm.clients c JOIN city_crm.client_billing_profiles b
      ON b.organization_id=c.organization_id AND b.client_id=c.id WHERE c.organization_id=$1 AND c.deleted_at IS NULL
      AND (CASE WHEN b.vat_country='EL' THEN 'GR' ELSE b.vat_country END)||':'||upper(regexp_replace(b.vat_number,'[[:space:]]','','g'))=$2 LIMIT 2`,[org,vat]);
    if(rows.length===1)client={id:rows[0].id,email:rows[0].email};
  }
  return {issuer:key.issuer,client};
}

export async function storePdf(db:PoolClient,org:string,issuer:string,mark:string,filename:string,bytes:Buffer,prior:string|null){
  if(!/^.{1,236}\.pdf$/iu.test(filename)||/[\\/\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(filename))
    throw new CityAccessError(400,'Χρησιμοποίησε ασφαλές όνομα αρχείου με κατάληξη .pdf έως 240 χαρακτήρες.');
  const args=[org,issuer,mark,filename,bytes];
  const result=prior?await db.query(`UPDATE city_crm.invoice_pdfs SET filename=$4,content=$5,version=gen_random_uuid(),
      actor=current_setting('app.city_user_id'),changed_at=now() WHERE organization_id=$1 AND issuer=$2 AND mark=$3 AND version=$6
      RETURNING filename,version`,[...args,prior]):
    await db.query(`INSERT INTO city_crm.invoice_pdfs(organization_id,issuer,mark,filename,content)
      VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING filename,version`,args);
  if(!result.rowCount)throw new CityAccessError(409,'Το PDF άλλαξε. Ανανέωσε τα Έσοδα.');
  return result.rows[0];
}

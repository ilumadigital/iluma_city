import 'server-only';
import {saveVat,type AcceptedVat} from './city-approved-vat';
import {randomUUID} from 'node:crypto';
import type {PoolClient} from 'pg';
import {CityAccessError} from './city-tenant';
import {validateClientDetails} from './city-client-fields';

// Called in the same RLS transaction as /clients. A link is explicit, never inferred
// from a name or shared email address. Retrying a completed conversion is read-only.
export async function convertLead(db:PoolClient,org:string,actor:string,id:string,version:number,lookup:AcceptedVat,manual?:unknown){
 const {rows:[lead]}=await db.query(`
  SELECT l.company_name,l.city,l.phone,l.client_id,l.version,w.details->>'email' AS email
  FROM city_crm.leads l LEFT JOIN city_crm.website_lead_submissions w
    ON w.organization_id=l.organization_id AND w.lead_id=l.id
  WHERE l.organization_id=$1 AND l.id=$2 AND l.deleted_at IS NULL FOR UPDATE OF l
 `,[org,id]);
 if(!lead)throw new CityAccessError(404,'Το lead δεν βρέθηκε.');
 if(lead.client_id)return {id:lead.client_id,created:false};
 if(lead.version!==version)throw new CityAccessError(409,'Το lead έχει αλλάξει. Ανανέωσε τη λίστα.');
 if (lookup.source==='manual' && (!manual || typeof manual!=='object' || Array.isArray(manual))) {
   throw new CityAccessError(400,'Συμπλήρωσε τα στοιχεία πελάτη.');
 }
 const details=lookup.source==='manual'
   ?validateClientDetails(Object.fromEntries(['name','trade_name','city','phone','email'].map(field=>
     [field,(manual as Record<string,unknown>)[field]])))
   :validateClientDetails({name:lookup.result.name||lead.company_name,trade_name:lookup.result.title,city:lookup.result.city||lead.city,
     phone:lead.phone||lookup.result.phone,email:lead.email||lookup.result.email});
 await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",[org+':lead-conversion']);
 const {rowCount}=await db.query(`
   SELECT 1 FROM city_crm.clients WHERE organization_id=$1 AND deleted_at IS NULL AND
   (lower(trim(name))=lower($2) OR lower(email)=lower($3) OR
    (length(regexp_replace($4::text,'[^0-9]','','g'))>=7 AND
     regexp_replace(phone,'[^0-9]','','g')=regexp_replace($4::text,'[^0-9]','','g')))
   LIMIT 1`,[org,details.name,details.email,details.phone]);
 if(rowCount)throw new CityAccessError(409,'Υπάρχει πιθανή αντιστοίχιση. Επίλεξε «Υπάρχων πελάτης» για να συνδέσεις το lead με την κατάλληλη καρτέλα.');
 const key=randomUUID();
 const {rows:[client]}=await db.query(`
   INSERT INTO city_crm.clients (organization_id,name,email,phone,city,idempotency_key,trade_name)
   VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id,name,trade_name,email,phone,city,version
 `,[org,details.name,details.email,details.phone,details.city,key,details.trade_name]);
 await saveVat(db,org,actor,client.id,lookup);
 const {rows:[link]}=await db.query(`
   UPDATE city_crm.leads SET client_id=$1,status='qualified',version=version+1,updated_at=now()
    WHERE organization_id=$2 AND id=$3 AND client_id IS NULL AND deleted_at IS NULL
    RETURNING id,client_id,version`,[client.id,org,id]);
 if(!link)throw new CityAccessError(409,'Το lead έχει ήδη συνδεθεί.');
 await db.query(`
  INSERT INTO city_crm.client_changes (organization_id,client_id,actor_user_id,action,request_payload,before_state,after_state,idempotency_key)
  VALUES ($1,$2,$3,'create',$4::jsonb,'{}'::jsonb,$5::jsonb,$6),($1,$2,$3,'link_lead',$7::jsonb,$8::jsonb,$9::jsonb,$10)
 `,[org,client.id,actor,JSON.stringify(details),JSON.stringify(client),key,JSON.stringify({lead_id:id}),
     JSON.stringify({lead_id:id,client_id:null}),JSON.stringify(link),randomUUID()]);
 return {id:client.id,created:true};
}

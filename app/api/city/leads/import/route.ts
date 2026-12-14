import {NextResponse,type NextRequest} from 'next/server';
import {createHash} from 'node:crypto';
import {getVerifiedCityUserId} from '@/lib/city-session';
import {withCityTenant,CityAccessError} from '@/lib/city-tenant';
import {leadRows} from '@/lib/city-lead-import';
export const runtime='nodejs';
export async function POST(req:NextRequest){
 try{
  if(process.env.CITY_CRM_ENABLED!=='true'||req.headers.get('origin')!==process.env.BETTER_AUTH_URL)throw new CityAccessError(403,'Δεν επιτρέπεται η εισαγωγή.');
  if(req.headers.get('content-type')!=='text/csv'||!/^\d{1,6}$/.test(req.headers.get('content-length')??'')||Number(req.headers.get('content-length'))>200000)throw new CityAccessError(413,'Όριο CSV 200 KB.');
  const actor=await getVerifiedCityUserId(req);
  if(!actor)throw new CityAccessError(401,'Απαιτείται σύνδεση.');
  let records;
  try{records=leadRows(await req.text())}catch{throw new CityAccessError(400,'Έλεγξε το CSV.')}
  return NextResponse.json(await withCityTenant(actor,req.headers.get('x-city-organization-id'),'write',async(db,org)=>{
   let added=0;
   for(const {name,city,phone,source} of records){
    const digits=phone.replace(/\D/g,'');
    const key='csv-'+createHash('sha256').update(JSON.stringify([name.toLowerCase(),city.toLowerCase(),digits])).digest('hex');
    const row=await db.query(`INSERT INTO city_crm.leads(organization_id,company_name,city,phone,source,idempotency_key)
    SELECT $1,$2,$3,$4,$5,$6 WHERE NOT EXISTS(
      SELECT 1 FROM city_crm.leads WHERE organization_id=$1 AND deleted_at IS NULL AND lower(company_name)=lower($2)
      AND lower(coalesce(city,''))=lower($3) AND regexp_replace(coalesce(phone,''),'[^0-9]','','g')=$7)
    ON CONFLICT(organization_id,idempotency_key) DO NOTHING RETURNING id`,[org,name,city,phone,source||'CSV',key,digits]);
    if(row.rowCount){
     await db.query("INSERT INTO city_crm.activities(organization_id,lead_id,actor_user_id,kind,note,idempotency_key) VALUES($1,$2,$3,'note','Εισαγωγή CSV',$4)",[org,row.rows[0].id,actor,key]);
     added++;
    }
   }
   return {added,skipped:records.length-added};
  }));
 }catch(e){return NextResponse.json({error:'Δεν ολοκληρώθηκε η εισαγωγή.'},{status:e instanceof CityAccessError?e.status:503})}
}

import 'server-only';
import { CityAccessError, withCityTenant } from '@/lib/city-tenant';
import { decryptIntegrationCredentials } from '@/lib/city-settings-crypto';
import { mapGemiCompany, selectCompany } from './city-gemi-fields';
import type { VatIdentity, VatLookupResult } from './city-vat-fields';

const base = 'https://opendata-api.businessportal.gr/api/opendata/v1';
type Context = { userId: string; org: string };
export function validGemiKey(value: unknown): value is string {
  return typeof value==='string' && /^[\x21-\x7e]{8,512}$/.test(value) && value!=='api-docs-key';
}
async function reserve({userId,org}:Context) {
  return withCityTenant(userId,org,'read',async(db,organizationId,role)=>{
    if (!['owner','admin','sales'].includes(role)) throw new CityAccessError(403,'CITY_ACCESS');
    await db.query("SELECT set_config('app.city_registry','on',true)");
    const {rows:[row]} = await db.query<{encrypted_payload:string}>(
      "SELECT encrypted_payload FROM city_crm.integration_credentials WHERE organization_id=$1 AND provider='gemi'",[organizationId]);
    if (!row) throw new CityAccessError(409,'GEMI_NOT_CONFIGURED');
    const key = decryptIntegrationCredentials(organizationId,'gemi',row.encrypted_payload).apiKey;
    if (!validGemiKey(key)) throw new CityAccessError(409,'GEMI_NOT_CONFIGURED');
    const locked = await db.query("SELECT singleton FROM city_crm.gemi_rate_limit WHERE singleton=true FOR UPDATE");
    if (locked.rowCount!==1) throw new CityAccessError(503,'GEMI_UNAVAILABLE');
    const booked = await db.query(
      "UPDATE city_crm.gemi_rate_limit SET calls=ARRAY(SELECT t FROM unnest(calls) AS t WHERE t>clock_timestamp()-interval '61 seconds') || ARRAY[clock_timestamp()] WHERE singleton=true AND cardinality(ARRAY(SELECT t FROM unnest(calls) AS t WHERE t>clock_timestamp()-interval '61 seconds'))<8 RETURNING singleton");
    if (!booked.rowCount) throw new CityAccessError(429,'GEMI_RATE_LIMITED');
    return key;
  });
}
async function get(ctx:Context,path:string) {
  const apiKey = await reserve(ctx);
  const response = await fetch(base+path,{method:'GET',headers:{Accept:'application/json',api_key:apiKey},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(10000)});
  if (!response.ok) {
    void response.body?.cancel().catch(()=>{});
    if (response.status===401 || response.status===403) throw new CityAccessError(401,'GEMI_UNAUTHORIZED');
    if (response.status===429) throw new CityAccessError(429,'GEMI_RATE_LIMITED');
    if (response.status===404) throw new CityAccessError(404,'GEMI_NOT_FOUND');
    throw new CityAccessError(503,'GEMI_UNAVAILABLE');
  }
  if (!response.body) throw new CityAccessError(503,'GEMI_UNAVAILABLE');
  const reader=response.body.getReader(), decoder=new TextDecoder('utf-8',{fatal:true});
  let bytes=0,body='';
  try {
    for (;;) {
      const {done,value}=await reader.read();
      if(done) return JSON.parse(body+decoder.decode()) as unknown;
      bytes+=value.byteLength;
      if(bytes>2*1024*1024) throw new CityAccessError(503,'GEMI_UNAVAILABLE');
      body+=decoder.decode(value,{stream:true});
    }
  } finally { void reader.cancel().catch(()=>{}); reader.releaseLock(); }
}
export async function testGemi(ctx:Context) {
  const result=await get(ctx,'/metadata/legalTypes');
  if (!Array.isArray(result) || !result.length || !result.some(x=>x && typeof x==='object' && typeof x.descr==='string')) throw new CityAccessError(503,'GEMI_UNAVAILABLE');
}
export async function checkGemi(ctx:Context, identity:VatIdentity):Promise<VatLookupResult> {
  if(identity.country!=='EL' || !/^\d{9}$/.test(identity.vat)) return {status:'needs_review'};
  try {
    const found=selectCompany(await get(ctx,'/companies?afm='+encodeURIComponent(identity.vat)+'&resultsSize=10'),identity.vat);
    if('status' in found) return found;
    return mapGemiCompany(await get(ctx,'/companies/'+found.registration.replace(/^0+/,'')),identity.vat,found.registration);
  } catch(e) {
    if(e instanceof CityAccessError) {
      if(e.message==='GEMI_NOT_CONFIGURED') return {status:'not_configured'};
      if(e.message==='GEMI_UNAUTHORIZED') return {status:'unauthorized'};
      if(e.message==='GEMI_RATE_LIMITED') return {status:'rate_limited'};
      if(e.message==='GEMI_NOT_FOUND') return {status:'not_found'};
    }
    return {status:'unavailable'};
  }
}

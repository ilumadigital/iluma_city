import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { getVerifiedCityUserId } from '@/lib/city-session';
import { CityAccessError, withCityTenant } from '@/lib/city-tenant';
import { encryptIntegrationCredentials } from '@/lib/city-settings-crypto';
import { testGemi, validGemiKey } from '@/lib/city-gemi';

export const runtime='nodejs';
export const dynamic='force-dynamic';
const json=(body:unknown,status=200)=>NextResponse.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
async function actor(req:NextRequest,write=false) {
  if(process.env.CITY_CRM_ENABLED!=='true') throw new CityAccessError(503,'CRM_DISABLED');
  const userId=await getVerifiedCityUserId(req);
  if(!userId) throw new CityAccessError(401,'UNAUTHORIZED');
  if(write && req.headers.get('origin')!==process.env.BETTER_AUTH_URL) throw new CityAccessError(403,'INVALID_ORIGIN');
  return userId;
}
function admin(role:string) { if(role!=='owner' && role!=='admin') throw new CityAccessError(403,'CITY_ACCESS'); }
function fail(e:unknown) {
  return e instanceof CityAccessError ? json({code:e.message},e.status) : json({code:'GEMI_UNAVAILABLE'},503);
}
export async function GET(req:NextRequest) {
  try {
    const userId=await actor(req);
    return json(await withCityTenant(userId,req.headers.get('x-city-organization-id'),'read',async(db,org,role)=>{
      admin(role);
      const {rows:[row]}=await db.query("SELECT updated_at FROM city_crm.integration_credentials WHERE organization_id=$1 AND provider='gemi'",[org]);
      return {configured:!!row,updated_at:row?.updated_at??null};
    }));
  } catch(e){return fail(e);}
}
export async function PUT(req:NextRequest) {
  try {
    const userId=await actor(req,true);
    if(req.headers.get('content-type')?.split(';')[0].trim()!=='application/json') return json({code:'JSON_REQUIRED'},415);
    if(!req.body || Number(req.headers.get('content-length'))>2048) return json({code:'INVALID_KEY'},400);
    const reader=req.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});
    let size=0,raw='';
    try {
      for(;;) {
        const {done,value}=await reader.read();
        if(done){raw+=decoder.decode();break;}
        size+=value.byteLength;
        if(size>2048) return json({code:'INVALID_KEY'},400);
        raw+=decoder.decode(value,{stream:true});
      }
    } finally {void reader.cancel().catch(()=>{});reader.releaseLock();}
    let data;
    try{data=JSON.parse(raw);}catch{return json({code:'INVALID_KEY'},400);}
    if(!data || typeof data!=='object' || Object.keys(data).length!==1 || !validGemiKey(data.apiKey)) return json({code:'INVALID_KEY'},400);
    await withCityTenant(userId,req.headers.get('x-city-organization-id'),'write',async(db,org,role)=>{
      admin(role);
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[org+':settings:gemi']);
      const existing=await db.query("SELECT 1 FROM city_crm.integration_credentials WHERE organization_id=$1 AND provider='gemi'",[org]);
      const encrypted=encryptIntegrationCredentials(org,'gemi',{apiKey:data.apiKey});
      await db.query("INSERT INTO city_crm.integration_credentials(organization_id,provider,encrypted_payload,updated_by) VALUES($1,'gemi',$2,$3) ON CONFLICT(organization_id,provider) DO UPDATE SET encrypted_payload=EXCLUDED.encrypted_payload,updated_at=now(),updated_by=EXCLUDED.updated_by",[org,encrypted,userId]);
      await db.query("INSERT INTO city_crm.integration_credential_events(organization_id,provider,actor_user_id,event_type) VALUES($1,'gemi',$2,$3)",[org,userId,existing.rowCount?'rotated':'configured']);
    });
    return json({saved:true,configured:true});
  } catch(e){return fail(e);}
}
export async function POST(req:NextRequest) {
  try {
    const userId=await actor(req,true);
    const org=await withCityTenant(userId,req.headers.get('x-city-organization-id'),'read',async(_db,org,role)=>{admin(role);return org;});
    await testGemi({userId,org});
    return json({connected:true});
  } catch(e){return fail(e);}
}

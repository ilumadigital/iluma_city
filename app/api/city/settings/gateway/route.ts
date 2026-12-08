import { NextResponse, type NextRequest } from 'next/server';
import { cityGatewayOrigin, cityGatewayProvider, gatewayCredentials, verifyGatewayCredentials } from '@/lib/city-gateway';
import { decryptIntegrationCredentials, encryptIntegrationCredentials } from '@/lib/city-settings-crypto';
import { getVerifiedCityUserId } from '@/lib/city-session';
import { CityAccessError, withCityTenant } from '@/lib/city-tenant';

export const runtime='nodejs';
export const dynamic='force-dynamic';

const json=(body:unknown,status=200)=>NextResponse.json(body,{status,headers:{'Cache-Control':'no-store'}});

function failure(issue:unknown) {
  if (issue instanceof CityAccessError) return json({error:issue.message},issue.status);
  if (issue instanceof SyntaxError) return json({error:'Μη έγκυρα στοιχεία.'},400);
  return json({error:'Οι ρυθμίσεις του Gateway δεν είναι διαθέσιμες.'},503);
}

async function verified(req:NextRequest) {
  if (process.env.CITY_CRM_ENABLED!=='true') throw new CityAccessError(503,'Οι διασυνδέσεις είναι ανενεργές.');
  const actor=await getVerifiedCityUserId(req);
  if (!actor) throw new CityAccessError(401,'Απαιτείται σύνδεση.');
  return actor;
}

function checkAdmin(role:string) {
  if (role!=='owner'&&role!=='admin') throw new CityAccessError(403,'Απαιτείται ρόλος Owner ή Admin.');
}

function verifyOrigin(req:NextRequest) {
  if (req.headers.get('origin')!==process.env.BETTER_AUTH_URL)
    throw new CityAccessError(403,'Μη έγκυρη προέλευση.');
}

export async function GET(req:NextRequest) {
  try {
    const actor=await verified(req);
    return await withCityTenant(actor,req.headers.get('x-city-organization-id'),'read',async (db,org,role)=>{
      checkAdmin(role);
      const {rows:[row]}=await db.query<{updated_at:string}>(
        'SELECT updated_at::text FROM city_crm.integration_credentials WHERE organization_id=$1 AND provider=$2',
        [org,cityGatewayProvider]);
      return json({configured:Boolean(row),updatedAt:row?.updated_at??null,origin:cityGatewayOrigin});
    });
  } catch (issue) { return failure(issue); }
}

export async function PUT(req:NextRequest) {
  try {
    const actor=await verified(req);
    verifyOrigin(req);
    if (req.headers.get('content-type')?.split(';',1)[0].trim()!=='application/json')
      throw new CityAccessError(415,'Απαιτούνται στοιχεία JSON.');
    const length=req.headers.get('content-length');
    if (!length||!/^\d{1,4}$/.test(length)||Number(length)>2048)
      throw new CityAccessError(413,'Το αίτημα είναι πολύ μεγάλο.');
    const input=gatewayCredentials(await req.json());
    return await withCityTenant(actor,req.headers.get('x-city-organization-id'),'write',async (db,org,role)=>{
      checkAdmin(role);
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[org+':settings:gateway-staging']);
      const existing=await db.query('SELECT 1 FROM city_crm.integration_credentials WHERE organization_id=$1 AND provider=$2',
        [org,cityGatewayProvider]);
      const ciphertext=encryptIntegrationCredentials(org,cityGatewayProvider,input);
      await db.query(`
        INSERT INTO city_crm.integration_credentials (organization_id,provider,encrypted_payload,updated_by)
        VALUES ($1,$2,$3,$4) ON CONFLICT (organization_id,provider) DO UPDATE
        SET encrypted_payload=EXCLUDED.encrypted_payload,updated_by=EXCLUDED.updated_by,updated_at=now()
      `,[org,cityGatewayProvider,ciphertext,actor]);
      await db.query(`
        INSERT INTO city_crm.integration_credential_events (organization_id,provider,actor_user_id,event_type)
        VALUES ($1,$2,$3,$4)
      `,[org,cityGatewayProvider,actor,existing.rowCount?'rotated':'configured']);
      return json({saved:true});
    });
  } catch (issue) { return failure(issue); }
}

export async function POST(req:NextRequest) {
  try {
    const actor=await verified(req);
    verifyOrigin(req);
    const credentials=await withCityTenant(actor,req.headers.get('x-city-organization-id'),'read',async (db,org,role)=>{
      checkAdmin(role);
      const {rows:[row]}=await db.query<{encrypted_payload:string}>(
        'SELECT encrypted_payload FROM city_crm.integration_credentials WHERE organization_id=$1 AND provider=$2',
        [org,cityGatewayProvider]);
      if (!row) throw new CityAccessError(409,'Αποθήκευσε πρώτα τα στοιχεία του Gateway.');
      return gatewayCredentials(decryptIntegrationCredentials(org,cityGatewayProvider,row.encrypted_payload));
    });
    await verifyGatewayCredentials(credentials);
    return json({verified:true});
  } catch (issue) { return failure(issue); }
}

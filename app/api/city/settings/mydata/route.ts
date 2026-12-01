import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import type { PoolClient } from 'pg';
import { CityAccessError, withCityTenant } from '@/lib/city-tenant';
import { getVerifiedCityUserId } from '@/lib/city-session';
import { encryptMydataCredentials } from '@/lib/city-settings-crypto';

export const runtime='nodejs';
export const dynamic='force-dynamic';

const reply=(body:unknown,status=200) =>
  NextResponse.json(body,{status,headers:{
    'Cache-Control':'no-store','Pragma':'no-cache','X-Content-Type-Options':'nosniff'
  }});

function handle(error:unknown) {
  if (error instanceof CityAccessError) return reply({error:error.message},error.status);
  if (error instanceof SyntaxError) return reply({error:'Invalid JSON'},400);
  // Never send runtime errors, SQL messages or secret material to the client.
  return reply({error:'Settings service unavailable'},503);
}

async function requireAdmin(db:PoolClient,org:string,userId:string):Promise<void> {
  const role=await db.query<{role:string}>(
    "SELECT role FROM city_crm.members WHERE organization_id=$1 AND auth_user_id=$2 AND role IN ('owner','admin')",
    [org,userId]
  );
  if (!role.rows.length) throw new CityAccessError(403,'Requires owner/admin access');
}

export async function GET(req:NextRequest) {
  if (process.env.CITY_CRM_ENABLED!=='true') return reply({error:'CRM disabled'},503);
  try {
    const userId=await getVerifiedCityUserId(req);
    if (!userId) return reply({error:'Unauthorized'},401);
    const status=await withCityTenant(
      userId,req.headers.get('x-city-organization-id'),'read',
      async (db,org) => {
        await requireAdmin(db,org,userId);
        const result=await db.query<{updated_at:string}>(
          "SELECT updated_at FROM city_crm.integration_credentials WHERE organization_id=$1 AND provider='mydata'",
          [org]
        );
        const settings=result.rows[0];
        return {
          configured:!!settings,
          updated_at:settings?.updated_at??null,
          external_access:'READ_ONLY',
          local_invoice_import_enabled:false,
          aade_writes_enabled:false
        };
      }
    );
    return reply(status);
  } catch(error) { return handle(error); }
}

export async function PUT(req:NextRequest) {
  if (process.env.CITY_CRM_ENABLED!=='true') return reply({error:'CRM disabled'},503);
  try {
    const userId=await getVerifiedCityUserId(req);
    if (!userId) return reply({error:'Unauthorized'},401);
    if (req.headers.get('origin')!==process.env.BETTER_AUTH_URL)
      return reply({error:'Invalid origin'},403);
    if (!(req.headers.get('content-type')||'').startsWith('application/json'))
      return reply({error:'JSON required'},415);
    if (Number(req.headers.get('content-length')||0)>4096)
      return reply({error:'Payload too large'},413);
    const raw:unknown=await req.json();
    if (!raw || typeof raw!=='object' || Array.isArray(raw))
      return reply({error:'Invalid JSON body'},400);
    const data=raw as Record<string,unknown>;
    if (Object.keys(data).some(k=>k!=='username'&&k!=='subscriptionKey'))
      return reply({error:'Unexpected setting'},400);
    const username=data.username;
    const subscriptionKey=data.subscriptionKey;
    if (typeof username!=='string' || !/^[A-Za-z0-9_.@-]{3,180}$/.test(username) ||
        typeof subscriptionKey!=='string' ||
        subscriptionKey.length<16 || subscriptionKey.length>512 ||
        /[\s\x00-\x1f]/.test(subscriptionKey))
      return reply({error:'Invalid myDATA API credentials format'},400);

    await withCityTenant(userId,req.headers.get('x-city-organization-id'),'write',
      async (db,org) => {
        await requireAdmin(db,org,userId);
        // Encrypt before INSERT. PostgreSQL never receives plaintext credentials.
        const encrypted=encryptMydataCredentials(org,{username,subscriptionKey});
        const found=await db.query(
          "SELECT 1 FROM city_crm.integration_credentials WHERE organization_id=$1 AND provider='mydata'",
          [org]
        );
        await db.query(
          "INSERT INTO city_crm.integration_credentials " +
          "(organization_id,provider,encrypted_payload,updated_by) " +
          "VALUES ($1,'mydata',$2,$3) ON CONFLICT (organization_id,provider) " +
          "DO UPDATE SET encrypted_payload=EXCLUDED.encrypted_payload, " +
          "updated_at=now(),updated_by=EXCLUDED.updated_by",
          [org,encrypted,userId]
        );
        await db.query(
          "INSERT INTO city_crm.integration_credential_events " +
          "(organization_id,provider,actor_user_id,event_type) " +
          "VALUES ($1,'mydata',$2,$3)",
          [org,userId,found.rows.length?'rotated':'configured']
        );
      }
    );
    return reply({saved:true,configured:true,aade_writes_enabled:false});
  } catch(error) { return handle(error); }
}

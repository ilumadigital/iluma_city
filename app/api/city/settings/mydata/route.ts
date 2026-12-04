import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import type { PoolClient } from 'pg';
import { CityAccessError, withCityTenant } from '@/lib/city-tenant';
import { getVerifiedCityUserId } from '@/lib/city-session';
import { decryptMydataCredentials, encryptMydataCredentials } from '@/lib/city-settings-crypto';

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
        const result=await db.query<{updated_at:string;encrypted_payload:string}>(
          "SELECT updated_at,encrypted_payload FROM city_crm.integration_credentials WHERE organization_id=$1 AND provider='mydata'",
          [org]
        );
        const settings=result.rows[0];
        let issuerVat: string | null = null;
        if (settings) {
          try { issuerVat=decryptMydataCredentials(org,settings.encrypted_payload).issuerVat??null; }
          catch { /* The credentials can still be replaced if the previous payload cannot be decrypted. */ }
        }
        return {
          configured:!!settings,
          updated_at:settings?.updated_at??null,
          issuer_vat:issuerVat,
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
    if (Object.keys(data).some(k=>!['username','subscriptionKey','issuerVat'].includes(k)))
      return reply({error:'Unexpected setting'},400);
    const {username,subscriptionKey,issuerVat}=data;
    const replacesCredentials='username' in data || 'subscriptionKey' in data;
    if ('issuerVat' in data && (typeof issuerVat!=='string' || !/^\d{9}$/.test(issuerVat) || issuerVat==='000000000'))
      return reply({error:'Συμπλήρωσε το εννιαψήφιο ΑΦΜ της εταιρείας.'},400);
    if (!replacesCredentials && typeof issuerVat!=='string')
      return reply({error:'Δεν υποβλήθηκε ρύθμιση.'},400);
    if (replacesCredentials && (typeof username!=='string' || !/^[A-Za-z0-9_.@-]{3,180}$/.test(username) ||
        typeof subscriptionKey!=='string' ||
        subscriptionKey.length<16 || subscriptionKey.length>512 ||
        /[\s\x00-\x1f]/.test(subscriptionKey)))
      return reply({error:'Invalid myDATA API credentials format'},400);

    await withCityTenant(userId,req.headers.get('x-city-organization-id'),'write',
      async (db,org) => {
        await requireAdmin(db,org,userId);
        const found=await db.query<{encrypted_payload:string}>(
          "SELECT encrypted_payload FROM city_crm.integration_credentials WHERE organization_id=$1 AND provider='mydata' FOR UPDATE",
          [org]
        );
        const before=found.rows[0];
        if (!replacesCredentials && !before)
          throw new CityAccessError(409,'Σύνδεσε πρώτα το myDATA στις Ρυθμίσεις.');
        let previous;
        if (before) {
          try { previous=decryptMydataCredentials(org,before.encrypted_payload); }
          catch { if (!replacesCredentials) throw new CityAccessError(409,'Ανανέωσε πρώτα τα στοιχεία σύνδεσης myDATA.'); }
        }
        if (!replacesCredentials && previous?.issuerVat===issuerVat) return;
        const current=typeof username==='string' && typeof subscriptionKey==='string'
          ? {username,subscriptionKey,issuerVat:previous?.issuerVat} : previous!;
        // Encrypt before INSERT. PostgreSQL never receives plaintext credentials.
        const encrypted=encryptMydataCredentials(org,{
          ...current,issuerVat:typeof issuerVat==='string'?issuerVat:current.issuerVat
        });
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

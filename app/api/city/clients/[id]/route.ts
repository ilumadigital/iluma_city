import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { CityAccessError, withCityTenant } from '@/lib/city-tenant';
import { getVerifiedCityUserId } from '@/lib/city-session';
import { clientContacts, clientChangeKey, clientVersion, sameClientDetails, validateClientDetails } from '@/lib/city-client-fields';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const json = (body:unknown,status=200) =>
  NextResponse.json(body,{status,headers:{'Cache-Control':'no-store'}});
function fail(error:unknown) {
  if (error instanceof CityAccessError) return json({error:error.message},error.status);
  if (error instanceof SyntaxError) return json({error:'Malformed JSON'},400);
  return json({error:'Service unavailable'},503);
}

async function change(req:NextRequest,context:{params:Promise<{id:string}>},action:'edit'|'delete',contactsOnly=false) {
  if (process.env.CITY_CRM_ENABLED !== 'true') return json({error:'CRM disabled'},503);
  try {
    const userId=await getVerifiedCityUserId(req);
    if (!userId) return json({error:'Unauthorized'},401);
    if (req.headers.get('origin')!==process.env.BETTER_AUTH_URL)
      return json({error:'Invalid origin'},403);
    if (!(req.headers.get('content-type')||'').startsWith('application/json'))
      return json({error:'JSON required'},415);
    if (Number(req.headers.get('content-length')||0)>16000)
      return json({error:'Payload too large'},413);
    const {id}=await context.params;
    if (!uuidRe.test(id)) return json({error:'Invalid Client ID'},400);
    const key=clientChangeKey(req.headers.get('idempotency-key'));
    const raw:unknown=await req.json();
    if (!raw || typeof raw!=='object' || Array.isArray(raw))
      return json({error:'Invalid JSON body'},400);
    const body=raw as Record<string,unknown>;
    const version=clientVersion(body.version);
    const contacts=contactsOnly?clientContacts(body):null;
    const full=action==='edit'&&!contacts?validateClientDetails(body,true):null;
    if (action==='delete' && Object.keys(body).some(k=>k!=='version'))
      return json({error:'Unexpected deletion fields'},400);
    const requestPayload={version,...(contacts??full)};
    const saved=await withCityTenant(userId,req.headers.get('x-city-organization-id'),'write',
      async (db,org) => {
        const previous=await db.query(
          'SELECT client_id,actor_user_id,action,request_payload FROM city_crm.client_changes WHERE organization_id=$1 AND idempotency_key=$2',
          [org,key]
        );
        if (previous.rows.length) {
          const prior=previous.rows[0];
          const p=prior.request_payload as Record<string,unknown>;
          const same=p.version===version && (action==='delete' ||
            (contacts ? !('name' in p) && p.email===contacts.email && p.phone===contacts.phone : !!full && sameClientDetails(p,full)));
          if (prior.client_id!==id || prior.actor_user_id!==userId ||
              prior.action!==action || !same)
            throw new CityAccessError(409,'Idempotency key reused');
          return {replayed:true};
        }
        const rows=await db.query(
          'SELECT id,name,trade_name,email,phone,city,notes,backstage_reference,version,deleted_at FROM city_crm.clients WHERE id=$1 AND organization_id=$2 AND deleted_at IS NULL FOR UPDATE',
          [id,org]
        );
        if (!rows.rows.length) throw new CityAccessError(404,'Active Client not found');
        if (action==='delete' && (await db.query(
          'SELECT 1 FROM city_crm.client_bookings WHERE organization_id=$1 AND client_id=$2 AND expires>now()', [org,id]
        )).rowCount) throw new CityAccessError(409,'Η συνάντηση αποθηκεύεται. Δοκίμασε ξανά σε λίγο.');
        const before=rows.rows[0];
        if (before.version!==version) throw new CityAccessError(409,'Client changed; reload');
        // Preserve the imported legal name and every unrelated field exactly as stored.
        const details=contacts?{...before,...contacts}:full;
        if (details && sameClientDetails(before,details))
          throw new CityAccessError(400,'Nothing changed');
        const updated=details
          ? await db.query(
              'UPDATE city_crm.clients SET name=$1,trade_name=$11,email=$2,phone=$3,city=$4,notes=$5,backstage_reference=$6,version=version+1,updated_at=now(),edited_at=now(),edited_by=$7 WHERE id=$8 AND organization_id=$9 AND version=$10 AND deleted_at IS NULL RETURNING id,name,trade_name,email,phone,city,notes,backstage_reference,version,updated_at,deleted_at',
              [details.name,details.email,details.phone,details.city,details.notes,details.backstage_reference,userId,id,org,version,details.trade_name]
            )
          : await db.query(
              'UPDATE city_crm.clients SET deleted_at=now(),deleted_by=$1,version=version+1,updated_at=now() WHERE id=$2 AND organization_id=$3 AND version=$4 AND deleted_at IS NULL RETURNING id,name,trade_name,email,phone,city,notes,backstage_reference,version,updated_at,deleted_at',
              [userId,id,org,version]
            );
        if (!updated.rows.length) throw new CityAccessError(409,'Client changed; reload');
        await db.query(
          'INSERT INTO city_crm.client_changes (organization_id,client_id,actor_user_id,action,request_payload,before_state,after_state,idempotency_key) VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7::jsonb,$8)',
          [org,id,userId,action,JSON.stringify(requestPayload),JSON.stringify(before),JSON.stringify(updated.rows[0]),key]
        );
        return {client:updated.rows[0],replayed:false};
      });
    return json(saved);
  } catch(error) { return fail(error); }
}

export async function GET(req:NextRequest,context:{params:Promise<{id:string}>}) {
  if (process.env.CITY_CRM_ENABLED !== 'true') return json({error:'CRM disabled'},503);
  try {
    const userId=await getVerifiedCityUserId(req);
    if (!userId) return json({error:'Unauthorized'},401);
    const {id}=await context.params;
    if (!uuidRe.test(id)) return json({error:'Invalid Client ID'},400);
    const profile=await withCityTenant(userId,req.headers.get('x-city-organization-id'),'read',
      async (db,org,role) => {
        const {rows:[client]}=await db.query(
          'SELECT c.id,c.version,c.name,c.trade_name,c.email,c.phone,c.city,c.notes,c.backstage_reference,c.created_at,'+
          ' b.vat_country,b.vat_number,b.timologio_customer_code,b.billing_address,b.registry_source,b.registry_data'+
          ' FROM city_crm.clients c LEFT JOIN city_crm.client_billing_profiles b'+
          ' ON b.organization_id=c.organization_id AND b.client_id=c.id'+
          ' WHERE c.organization_id=$1 AND c.id=$2 AND c.deleted_at IS NULL',
          [org,id]
        );
        if (!client) throw new CityAccessError(404,'Ο πελάτης δεν είναι διαθέσιμος.');
        const {rows:leads}=await db.query(
          'SELECT id,company_name FROM city_crm.leads WHERE organization_id=$1 AND client_id=$2 AND deleted_at IS NULL ORDER BY company_name,id',
          [org,id]
        );
        return {client,leads,canEditContacts:['owner','admin','sales'].includes(role),financeAvailable:role==='owner'||role==='admin',
          agreementsAvailable:role==='owner'||role==='admin'||role==='finance'};
      });
    return json(profile);
  } catch (error) { return fail(error); }
}

export async function PATCH(req:NextRequest,context:{params:Promise<{id:string}>}) {
  return change(req,context,'edit',true);
}

export async function PUT(req:NextRequest,context:{params:Promise<{id:string}>}) {
  return change(req,context,'edit');
}
export async function DELETE(req:NextRequest,context:{params:Promise<{id:string}>}) {
  return change(req,context,'delete');
}

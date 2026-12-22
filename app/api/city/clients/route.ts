import {approvedVat,saveVat} from '@/lib/city-approved-vat';
import {convertLead} from '@/lib/city-lead-conversion';
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { CityAccessError, withCityTenant } from '@/lib/city-tenant';
import { getVerifiedCityUserId } from '@/lib/city-session';
import { clientChangeKey, sameClientDetails, validateClientDetails } from '@/lib/city-client-fields';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const json = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
function fail(error: unknown) {
  if (error instanceof CityAccessError) return json({ error: error.message }, error.status);
  if ((error as {code?:string})?.code==='23505') return json({error:'Το ΑΦΜ υπάρχει ήδη. Σύνδεσε το lead με την υπάρχουσα καρτέλα.'},409);
  if (error instanceof SyntaxError) return json({ error: 'Malformed JSON' }, 400);
  return json({ error: 'Service unavailable' }, 503);
}

export async function GET(req: NextRequest) {
  if (process.env.CITY_CRM_ENABLED !== 'true') return json({ error: 'CRM disabled' },503);
  try {
    const userId = await getVerifiedCityUserId(req);
    if (!userId) return json({ error: 'Unauthorized' },401);
    const search = (req.nextUrl.searchParams.get('q') ?? '').trim().slice(0, 200);
    const data = await withCityTenant(userId,req.headers.get('x-city-organization-id'),'read',
      async (db,org,role) => {
        if(req.nextUrl.searchParams.get('view')==='link'){
          if(!['owner','admin','sales'].includes(role))throw new CityAccessError(403,'Δεν επιτρέπεται η σύνδεση.');
          if(!search)return {clients:[]};
          const matches=await db.query(`
            SELECT id,name,trade_name,city,phone,email FROM city_crm.clients
            WHERE organization_id=$1 AND deleted_at IS NULL AND (
              position(lower($2) IN lower(concat_ws(' ',name,trade_name,phone,email)))>0 OR
              (length(regexp_replace($2,'[^0-9]','','g'))>=5 AND
               position(regexp_replace($2,'[^0-9]','','g') IN regexp_replace(phone,'[^0-9]','','g'))>0))
            ORDER BY (lower(name)=lower($2)) DESC,name,id LIMIT 20`,[org,search]);
          return {clients:matches.rows};
        }
        const clients = await db.query(
          "SELECT c.id,c.name,c.trade_name,c.email,c.phone,c.city,c.notes,c.backstage_reference,c.version,c.created_at, " +
          "b.timologio_customer_code,b.vat_country,b.vat_number,b.billing_address,b.registry_source,b.registry_data, " +
          "(SELECT count(*)::int FROM city_crm.leads l WHERE l.organization_id=c.organization_id " +
          "AND l.client_id=c.id AND l.deleted_at IS NULL) AS linked_leads " +
          "FROM city_crm.clients c LEFT JOIN city_crm.client_billing_profiles b " +
          "ON b.organization_id=c.organization_id AND b.client_id=c.id " +
          "WHERE c.organization_id=$1 AND c.deleted_at IS NULL AND ($2='' OR EXISTS (" +
          "SELECT 1 FROM unnest(ARRAY[c.name,c.trade_name,c.city,c.email,b.vat_number,b.timologio_customer_code,b.registry_data->>'registration']) AS field " +
          "WHERE strpos(lower(field),lower($2))>0)) " +
          "ORDER BY c.created_at DESC,c.id DESC LIMIT 200",
          [org,search]
        );
        const available = await db.query(
          'SELECT id,company_name FROM city_crm.leads WHERE organization_id=$1 AND deleted_at IS NULL AND client_id IS NULL ORDER BY company_name,id LIMIT 200',
          [org]
        );
        const links = await db.query(
          'SELECT l.client_id,l.id,l.company_name FROM city_crm.leads l JOIN city_crm.clients c ON c.organization_id=l.organization_id AND c.id=l.client_id WHERE l.organization_id=$1 AND l.deleted_at IS NULL AND c.deleted_at IS NULL ORDER BY l.company_name LIMIT 500',
          [org]
        );
        const isAdmin=role==='owner'||role==='admin';
        return { organization_id:org,clients:clients.rows,unlinked_leads:available.rows,linked_leads:links.rows,
          can_import_timologio:isAdmin,vat_lookup:isAdmin };
      });
    return json(data);
  } catch (error) { return fail(error); }
}

export async function POST(req: NextRequest) {
  if (process.env.CITY_CRM_ENABLED !== 'true') return json({ error: 'CRM disabled' },503);
  try {
    const userId = await getVerifiedCityUserId(req);
    if (!userId) return json({ error: 'Unauthorized' },401);
    if (req.headers.get('origin') !== process.env.BETTER_AUTH_URL)
      return json({ error: 'Invalid origin' },403);
    if (!(req.headers.get('content-type') || '').startsWith('application/json'))
      return json({ error: 'JSON required' },415);
    if (Number(req.headers.get('content-length') || 0) > 16000)
      return json({ error: 'Payload too large' },413);
    const key = clientChangeKey(req.headers.get('idempotency-key'));
    const raw: unknown = await req.json();
    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
      return json({ error: 'Invalid JSON body' },400);
    if('fromLead' in raw){
      const {fromLead,version,registry,manual}=raw as Record<string,unknown>;
      if(typeof fromLead!=='string'||!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(fromLead)||
         typeof version!=='number'||!Number.isSafeInteger(version)||!registry||Object.keys(raw).some(k=>!['fromLead','version','registry','manual'].includes(k)))
        return json({error:'Μη έγκυρο lead.'},400);
      const result=await withCityTenant(userId,req.headers.get('x-city-organization-id'),'write',
        async(db,org)=>convertLead(db,org,userId,fromLead,version,await approvedVat(db,org,registry),manual));
      return json(result,result.created?201:200);
    }
    const {registry,...fields}=raw as Record<string,unknown>;
    const details = validateClientDetails(fields);
    const saved = await withCityTenant(userId,req.headers.get('x-city-organization-id'),'write',
      async (db,org) => {
        const vat=registry===undefined?null:await approvedVat(db,org,registry);
        const created = await db.query(
          'INSERT INTO city_crm.clients (organization_id,name,email,phone,city,notes,backstage_reference,idempotency_key,trade_name) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT DO NOTHING RETURNING id,name,trade_name,email,phone,city,notes,backstage_reference,version,created_at',
          [org,details.name,details.email,details.phone,details.city,details.notes,details.backstage_reference,key,details.trade_name]
        );
        if (created.rows.length) {
          const value = created.rows[0];
          if(vat)await saveVat(db,org,userId,value.id,vat);
          await db.query(
            'INSERT INTO city_crm.client_changes (organization_id,client_id,actor_user_id,action,request_payload,before_state,after_state,idempotency_key) VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7::jsonb,$8)',
            [org,value.id,userId,'create',JSON.stringify(details),'{}',JSON.stringify(value),key]
          );
          return { client:value,created:true };
        }
        const original = await db.query(
          'SELECT id,name,trade_name,email,phone,city,notes,backstage_reference,version,created_at,deleted_at FROM city_crm.clients WHERE organization_id=$1 AND idempotency_key=$2',
          [org,key]
        );
        if (!original.rows.length || original.rows[0].deleted_at !== null ||
            !sameClientDetails(original.rows[0],details))
          throw new CityAccessError(409, 'Idempotency key reused');
        if(vat){
          const matched=await db.query('SELECT 1 FROM city_crm.client_billing_profiles WHERE organization_id=$1 AND client_id=$2 AND vat_number=$3 AND vat_country=$4',
            [org,original.rows[0].id,vat.identity.vat,vat.identity.country==='EL'?'GR':vat.identity.country]);
          if(!matched.rowCount)throw new CityAccessError(409,'Το ΑΦΜ διαφέρει από την αρχική εγγραφή.');
        }
        return { client:original.rows[0],created:false };
      });
    return json(saved.client,saved.created ? 201 : 200);
  } catch (error) { return fail(error); }
}

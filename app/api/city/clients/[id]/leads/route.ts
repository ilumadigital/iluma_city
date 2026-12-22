import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { CityAccessError, withCityTenant } from '@/lib/city-tenant';
import { getVerifiedCityUserId } from '@/lib/city-session';
import { clientChangeKey, clientVersion } from '@/lib/city-client-fields';
import { normalizeVat } from '@/lib/city-vat-fields';
import { vatClient } from '@/lib/city-approved-vat';

export const runtime='nodejs';
export const dynamic='force-dynamic';
const uuidRe=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const json=(body:unknown,status=200)=>NextResponse.json(body,{status,headers:{'Cache-Control':'no-store'}});

export async function POST(req:NextRequest,context:{params:Promise<{id:string}>}) {
  if (process.env.CITY_CRM_ENABLED!=='true') return json({error:'CRM disabled'},503);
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
    const fields=raw as Record<string,unknown>;
    const leadId=fields.lead_id;
    if (typeof leadId!=='string' || !uuidRe.test(leadId) ||
        Object.keys(fields).some(k=>!['lead_id','version','identity'].includes(k)))
      return json({error:'Invalid Lead ID'},400);
    const version=fields.version===undefined?null:clientVersion(fields.version);
    const vat=fields.identity as Record<string,unknown>|undefined;
    const identity=normalizeVat(vat?.country,vat?.vat);
    if(fields.identity!==undefined&&!identity)return json({error:'Έλεγξε το ΑΦΜ.'},400);

    const data=await withCityTenant(userId,req.headers.get('x-city-organization-id'),'write',
      async (db,org) => {
        const previous=await db.query(
          'SELECT client_id,actor_user_id,action,request_payload FROM city_crm.client_changes WHERE organization_id=$1 AND idempotency_key=$2',
          [org,key]
        );
        if (previous.rows.length) {
          const prior=previous.rows[0];
          if (prior.client_id!==id || prior.actor_user_id!==userId ||
              prior.action!=='link_lead' ||
              (prior.request_payload as {lead_id?:string}).lead_id!==leadId)
            throw new CityAccessError(409,'Idempotency key reused');
          return {replayed:true};
        }
        // FOR SHARE blocks archiving this Client during the linking transaction.
        const active=await db.query(
          'SELECT id FROM city_crm.clients WHERE id=$1 AND organization_id=$2 AND deleted_at IS NULL FOR SHARE',
          [id,org]
        );
        if (!active.rows.length) throw new CityAccessError(404,'Active Client not found');
        if(identity && (await vatClient(db,org,identity))?.id!==id)
          throw new CityAccessError(409,'Το ΑΦΜ δεν αντιστοιχεί στην καρτέλα. Κάνε νέο έλεγχο.');

        // One Lead can be assigned only when currently unlinked.
        const linked=await db.query(
          `UPDATE city_crm.leads SET client_id=$1,status='qualified',version=version+1,updated_at=now()
           WHERE id=$2 AND organization_id=$3 AND client_id IS NULL AND deleted_at IS NULL
           AND ($4::int IS NULL OR version=$4) RETURNING id,company_name,client_id,status,version`,
          [id,leadId,org,version]
        );
        if (!linked.rows.length) {
          const exists=await db.query(
            'SELECT client_id FROM city_crm.leads WHERE id=$1 AND organization_id=$2 AND deleted_at IS NULL',
            [leadId,org]
          );
          if(exists.rows[0]?.client_id===id)return {replayed:true};
          throw new CityAccessError(exists.rows.length?409:404,
            exists.rows.length?'Το lead άλλαξε ή συνδέθηκε ήδη. Άνοιξε ξανά την καρτέλα.':'Το lead δεν είναι διαθέσιμο.');
        }
        const linkedLead=linked.rows[0];
        await db.query(
          'INSERT INTO city_crm.client_changes (organization_id,client_id,actor_user_id,action,request_payload,before_state,after_state,idempotency_key) VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7::jsonb,$8)',
          [org,id,userId,'link_lead',JSON.stringify({lead_id:leadId}),
           JSON.stringify({lead_id:leadId,client_id:null}),
           JSON.stringify(linkedLead),key]
        );
        return {lead:linkedLead,replayed:false};
      });
    return json(data);
  } catch (error) {
    if (error instanceof CityAccessError) return json({error:error.message},error.status);
    if (error instanceof SyntaxError) return json({error:'Malformed JSON'},400);
    return json({error:'Service unavailable'},503);
  }
}

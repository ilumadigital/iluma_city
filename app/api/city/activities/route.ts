import {saveWork} from '@/lib/city-work';
import {FinancialInputError} from '@/lib/city-financial-fields';
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { CityAccessError, withCityTenant } from '@/lib/city-tenant';
import { getVerifiedCityUserId } from '@/lib/city-session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const validOutcomes = ['Booked', 'SMS / Email', 'No','No Answer'] as const;
type Outcome = (typeof validOutcomes)[number];

const respond = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

function handleError(error: unknown) {
  if (error instanceof CityAccessError) return respond({ error: error.message }, error.status);
  if(error instanceof FinancialInputError)return respond({error:error.message},400);
  if (error instanceof SyntaxError) return respond({ error: 'Malformed JSON' }, 400);
  return respond({ error: 'Service unavailable' }, 503);
}

export async function GET(req: NextRequest) {
  if (process.env.CITY_CRM_ENABLED !== 'true') return respond({ error: 'CRM disabled' }, 503);
  try {
    const userId = await getVerifiedCityUserId(req);
    if (!userId) return respond({ error: 'Unauthorized' }, 401);

    const data = await withCityTenant(
      userId, req.headers.get('x-city-organization-id'), 'read',
      async (client, organizationId) => {
        const [leads, activities] = await Promise.all([
          client.query(
            'SELECT id,company_name FROM city_crm.leads WHERE organization_id=$1 AND deleted_at IS NULL ORDER BY company_name,id LIMIT 500',
            [organizationId]
          ),
          client.query(
            `SELECT a.id,a.lead_id,a.kind,a.outcome,a.note,a.occurred_at,a.version,a.edited_at,l.company_name
             FROM city_crm.activities a
             LEFT JOIN city_crm.leads l ON l.organization_id=a.organization_id AND l.id=a.lead_id
             WHERE a.organization_id=$1 AND a.deleted_at IS NULL AND a.kind IN ('call','message','status_change')
             ORDER BY a.occurred_at DESC,a.id DESC LIMIT 100`,
            [organizationId]
          )
        ]);
        return { organization_id: organizationId, leads: leads.rows, activities: activities.rows };
      }
    );
    return respond(data);
  } catch (error) {
    return handleError(error);
  }
}

export async function POST(req: NextRequest) {
  if (process.env.CITY_CRM_ENABLED !== 'true') return respond({ error: 'CRM disabled' }, 503);
  try {
    const userId = await getVerifiedCityUserId(req);
    if (!userId) return respond({ error: 'Unauthorized' }, 401);
    if (req.headers.get('origin') !== process.env.BETTER_AUTH_URL) return respond({ error: 'Invalid origin' }, 403);
    if (!(req.headers.get('content-type') || '').startsWith('application/json')) return respond({ error: 'JSON required' }, 415);
    if (Number(req.headers.get('content-length') || 0) > 16000) return respond({ error: 'Payload too large' }, 413);
    const key = req.headers.get('idempotency-key') || '';
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{15,127}$/.test(key)) return respond({ error: 'Invalid idempotency key' }, 400);

    const parsed: unknown = await req.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return respond({ error: 'Invalid JSON body' }, 400);
    const body = parsed as Record<string, unknown>;
    if (typeof body.lead_id !== 'string' || !uuidRe.test(body.lead_id)) return respond({ error: 'Invalid Lead ID' }, 400);
    if (!validOutcomes.includes(body.outcome as Outcome)) return respond({ error: 'Invalid outcome' }, 400);
    if (body.note != null && typeof body.note !== 'string') return respond({ error: 'Invalid note' }, 400);
    const note = typeof body.note === 'string' ? body.note.trim() : '';
    if (note.length > 1000) return respond({ error: 'Note too long' }, 400);

    const leadId = body.lead_id;
    const outcome = body.outcome as Outcome;
    const kind = outcome === 'SMS / Email' ? 'message' : 'call';
    const result = await withCityTenant(
      userId, req.headers.get('x-city-organization-id'), 'write',
      async (client, organizationId) => {
        const lead = await client.query(
          'SELECT id,company_name,client_id FROM city_crm.leads WHERE organization_id=$1 AND id=$2 AND deleted_at IS NULL',
          [organizationId, leadId]
        );
        if (!lead.rows.length) throw new CityAccessError(404, 'Lead not found');

        const inserted = await client.query(
          `INSERT INTO city_crm.activities
             (organization_id,lead_id,actor_user_id,kind,outcome,note,idempotency_key)
             VALUES ($1,$2,$3,$4,$5,$6,$7)
             ON CONFLICT (organization_id,idempotency_key) DO NOTHING
             RETURNING id,lead_id,kind,outcome,note,occurred_at,version,edited_at`,
          [organizationId, leadId, userId, kind, outcome, note || null, key]
        );
        if (inserted.rows.length){
          if(body.due_at&&(outcome==='Booked'||outcome==='No Answer')){
           const meeting=outcome==='Booked';
           await saveWork(client,organizationId,{id:inserted.rows[0].id,version:0,kind:meeting?'calendar':'callbacks',
             title:lead.rows[0].company_name.slice(0,160),stage:meeting?'Ραντεβού':'Προγραμματισμένη',
             priority:2,lead_id:leadId,client_id:lead.rows[0].client_id,due_at:body.due_at,notes:note});
          }
          return {entry:inserted.rows[0],created:true};
        }

        const existing = await client.query(
          'SELECT id,lead_id,kind,outcome,note,occurred_at,version,edited_at FROM city_crm.activities WHERE organization_id=$1 AND idempotency_key=$2',
          [organizationId, key]
        );
        if (!existing.rows.length) throw new CityAccessError(409, 'Retry conflict');
        const event = existing.rows[0];
        if (event.lead_id !== leadId || event.kind !== kind || event.outcome !== outcome || (event.note ?? '') !== note) {
          throw new CityAccessError(409, 'Idempotency key reused');
        }
        return { entry: event, created: false };
      }
    );

    return respond(result.entry, result.created ? 201 : 200);
  } catch (error) {
    return handleError(error);
  }
}

import {randomUUID} from 'node:crypto';
import {after} from 'next/server';
import {syncLeadCalendar} from '@/lib/city-lead-calendar';
import {address} from '@/lib/city-message-fields';
import {saveLeadContact,wakeLeadContacts} from '@/lib/city-lead-followup';
import {leadPage} from '@/lib/city-lead-page';
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { CityAccessError, withCityTenant } from '@/lib/city-tenant';
import { getVerifiedCityUserId } from '@/lib/city-session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const json = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

function field(value: unknown, max: number): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') throw new CityAccessError(400, 'Invalid field');
  const result = value.trim();
  if (!result || result.length > max) throw new CityAccessError(400, 'Invalid field');
  return result;
}

async function authenticatedId(req: NextRequest): Promise<string | null> {
  return getVerifiedCityUserId(req);
}

function handleError(error: unknown) {
  if (error instanceof CityAccessError) return json({ error: error.message }, error.status);
  if (error instanceof SyntaxError) return json({ error: 'Malformed JSON' }, 400);
  // No raw SQL/stack/customer information in HTTP responses.
  return json({ error: 'Service unavailable' }, 503);
}

export async function GET(req: NextRequest) {
  if (process.env.CITY_CRM_ENABLED !== 'true') return json({ error: 'CRM disabled' }, 503);
  try {
    const userId = await authenticatedId(req);
    if (!userId) return json({ error: 'Unauthorized' }, 401);
    const query=req.nextUrl.searchParams.get('q')?.trim().slice(0,200)||'';
    const status=req.nextUrl.searchParams.get('status')||'';
    const offset=req.nextUrl.searchParams.get('offset')||'0';
    if(!/^\d{1,6}$/.test(offset))return json({error:'Invalid offset'},400);
    const data = await withCityTenant(userId, req.headers.get('x-city-organization-id'), 'read', async (client, organizationId, role) => {
      if (['owner','admin','sales'].includes(role)) await wakeLeadContacts(client, organizationId);
      return {...await leadPage(client,organizationId,query,status,Number(offset)),canMessage:['owner','admin'].includes(role),canReadCalendar:['owner','admin','sales'].includes(role)};
    });
    return json(data);
  } catch (error) {
    return handleError(error);
  }
}

export async function POST(req: NextRequest) {
  if (process.env.CITY_CRM_ENABLED !== 'true') return json({ error: 'CRM disabled' }, 503);
  try {
    const userId = await authenticatedId(req);
    if (!userId) return json({ error: 'Unauthorized' }, 401);
    if (req.headers.get('origin') !== process.env.BETTER_AUTH_URL) return json({ error: 'Invalid origin' }, 403);
    if (!(req.headers.get('content-type') || '').startsWith('application/json')) {
      return json({ error: 'JSON required' }, 415);
    }
    if (Number(req.headers.get('content-length') || 0) > 16000) {
      return json({ error: 'Payload too large' }, 413);
    }
    const key = req.headers.get('idempotency-key') || '';
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{15,127}$/.test(key)) {
      return json({ error: 'Valid idempotency-key header required' }, 400);
    }
    const body: unknown = await req.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return json({ error: 'Invalid JSON body' }, 400);
    }
    const input = body as Record<string, unknown>;
    const companyName = field(input.company_name, 200);
    if (!companyName) return json({ error: 'company_name is required' }, 400);
    const city = field(input.city, 120);
    const phone = field(input.phone, 60);
    const source = field(input.source, 120);
    const email=field(input.email,254);
    if(email&&!address('email',email))return json({error:'Μη έγκυρο email.'},400);
    const note = field(input.note, 3000);
    const result = await withCityTenant(userId, req.headers.get('x-city-organization-id'), 'write', async (client, organizationId) => {
      const inserted = await client.query(
        'INSERT INTO city_crm.leads (organization_id,company_name,city,phone,source,idempotency_key,email) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (organization_id,idempotency_key) DO NOTHING RETURNING id,company_name,city,phone,source,status,created_at',
        [organizationId, companyName, city, phone, source, key,email]
      );
      if (inserted.rows.length) {
        const lead = inserted.rows[0];
        // Keep lead creation and audit in the same transaction.
        await client.query(
          "INSERT INTO city_crm.activities (organization_id,lead_id,actor_user_id,kind,note,idempotency_key) VALUES ($1,$2,$3,'note',$4,$5)",
          [organizationId, lead.id, userId, 'Lead created', key]
        );
        if(note){
          const action=await saveLeadContact(client,organizationId,userId,lead.id,randomUUID(),{action:'note',note,when:input.when});
          {
            const latest=await client.query('SELECT status,version,deleted_at FROM city_crm.leads WHERE id=$1 AND organization_id=$2',[lead.id,organizationId]);
            Object.assign(lead,latest.rows[0]);
          }
          if(action.scheduled)return {created:true,lead,sync:organizationId};
        }
        return { created: true, lead };
      }
      const existing = await client.query(
        'SELECT id,company_name,city,phone,source,status,created_at,version FROM city_crm.leads WHERE organization_id=$1 AND idempotency_key=$2',
        [organizationId, key]
      );
      if (!existing.rows.length) throw new Error('IDEMPOTENCY_CONFLICT');
      return { created: false, lead: existing.rows[0] };
    });
    if(result.sync)after(async()=>{try{await syncLeadCalendar(userId,result.sync,result.lead.id)}catch{console.warn('CITY_CONTACT_CALENDAR_RETRY')}});
    return json(result.lead, result.created ? 201 : 200);
  } catch (error) {
    return handleError(error);
  }
}

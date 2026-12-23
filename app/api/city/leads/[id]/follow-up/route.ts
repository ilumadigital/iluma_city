import { after, NextResponse, type NextRequest } from 'next/server';
import { CityAccessError, withCityTenant } from '@/lib/city-tenant';
import { getVerifiedCityUserId } from '@/lib/city-session';
import { saveLeadContact } from '@/lib/city-lead-followup';
import {finishRemovals} from '@/lib/city-agenda-remove';
import { syncLeadCalendar } from '@/lib/city-lead-calendar';

export const runtime = 'nodejs';
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const json = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    if (process.env.CITY_CRM_ENABLED !== 'true') return json({}, 503);
    const actor = await getVerifiedCityUserId(req);
    if (!actor) return json({}, 401);
    if (req.headers.get('origin') !== process.env.BETTER_AUTH_URL) return json({}, 403);
    if (!req.headers.get('content-type')?.startsWith('application/json')) return json({}, 415);
    const { id } = await context.params;
    const key = req.headers.get('idempotency-key') || '';
    if (!uuid.test(key) || !uuid.test(id)) return json({}, 400);
    if (Number(req.headers.get('content-length')) > 16000) return json({}, 413);
    const raw = await req.text();
    if (Buffer.byteLength(raw) > 16000) return json({}, 413);
    const input = JSON.parse(raw);
    if (!input || typeof input !== 'object' || Array.isArray(input)) return json({}, 400);
    const result = await withCityTenant(
      actor,
      req.headers.get('x-city-organization-id'),
      'write',
      async (db, org) => {
        const { scheduled,jobs,command } = await saveLeadContact(db, org, actor, id, key, input);
        const connected =
          scheduled &&
          !!(await db.query('SELECT 1 FROM city_crm.calendar_connection WHERE organization_id=$1', [org]))
            .rowCount;
        return { org, scheduled, connected,jobs,command };
      },
    );
    if (result.connected)
      after(async () => {
        try {
          await syncLeadCalendar(actor, result.org, id);
        } catch {
          console.warn('CITY_CONTACT_CALENDAR_RETRY');
        }
      });
    const pending=!await finishRemovals(actor,result.org,result.jobs);
    return json({ scheduled: result.scheduled, connected: result.connected,command:result.command,pending });
  } catch (error) {
    if (error instanceof CityAccessError) return json({ error: error.message }, error.status);
    if (error instanceof SyntaxError) return json({}, 400);
    return json({}, 503);
  }
}

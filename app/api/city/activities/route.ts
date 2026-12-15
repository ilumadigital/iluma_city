import { quickLog, logContact, undoContact } from '@/lib/city-quick-log';
import { financialId, FinancialInputError } from '@/lib/city-financial-fields';
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { CityAccessError, withCityTenant } from '@/lib/city-tenant';
import { getVerifiedCityUserId } from '@/lib/city-session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const validOutcomes = ['Booked', 'SMS / Email', 'No', 'No Answer'] as const;
type Outcome = (typeof validOutcomes)[number];

const respond = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

function handleError(error: unknown) {
  if (error instanceof CityAccessError) return respond({ error: error.message }, error.status);
  if (error instanceof FinancialInputError) return respond({ error: error.message }, 400);
  if (error instanceof SyntaxError) return respond({ error: 'Malformed JSON' }, 400);
  return respond({ error: 'Service unavailable' }, 503);
}

export async function GET(req: NextRequest) {
  if (process.env.CITY_CRM_ENABLED !== 'true') return respond({ error: 'CRM disabled' }, 503);
  try {
    const userId = await getVerifiedCityUserId(req);
    if (!userId) return respond({ error: 'Unauthorized' }, 401);

    const data = await withCityTenant(
      userId,
      req.headers.get('x-city-organization-id'),
      'read',
      (client, organizationId) => quickLog(client, organizationId, userId, req.nextUrl.searchParams),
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
    if (req.headers.get('origin') !== process.env.BETTER_AUTH_URL)
      return respond({ error: 'Invalid origin' }, 403);
    if (!(req.headers.get('content-type') || '').startsWith('application/json'))
      return respond({ error: 'JSON required' }, 415);
    if (Number(req.headers.get('content-length') || 0) > 16000)
      return respond({ error: 'Payload too large' }, 413);
    const key = req.headers.get('idempotency-key') || '';
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{15,127}$/.test(key))
      return respond({ error: 'Invalid idempotency key' }, 400);

    const parsed: unknown = await req.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
      return respond({ error: 'Invalid JSON body' }, 400);
    const body = parsed as Record<string, unknown>;
    if (body.action === 'undo')
      return respond(
        await withCityTenant(userId, req.headers.get('x-city-organization-id'), 'write', (db, org) =>
          undoContact(db, org, userId, financialId(body.id)),
        ),
      );
    if (typeof body.lead_id !== 'string' || !uuidRe.test(body.lead_id))
      return respond({ error: 'Invalid Lead ID' }, 400);
    if (!validOutcomes.includes(body.outcome as Outcome)) return respond({ error: 'Invalid outcome' }, 400);
    if (body.note != null && typeof body.note !== 'string') return respond({ error: 'Invalid note' }, 400);
    const note = typeof body.note === 'string' ? body.note.trim() : '';
    if (note.length > 1000) return respond({ error: 'Note too long' }, 400);

    const leadId = body.lead_id;
    const outcome = body.outcome as Outcome;
    const result = await withCityTenant(
      userId,
      req.headers.get('x-city-organization-id'),
      'write',
      (client, organizationId) =>
        logContact(client, organizationId, userId, key, leadId, outcome, note, body),
    );

    return respond(result.entry, result.created ? 201 : 200);
  } catch (error) {
    return handleError(error);
  }
}

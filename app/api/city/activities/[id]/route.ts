import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { CityAccessError, withCityTenant } from '@/lib/city-tenant';
import { getVerifiedCityUserId } from '@/lib/city-session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const outcomes = ['Booked', 'SMS / Email', 'No','No Answer'] as const;
type Outcome = typeof outcomes[number];
type Action = 'edit' | 'delete';
type Activity = {
  id: string; lead_id: string; kind: string; outcome: string;
  note: string | null; version: number; deleted_at: string | null;
};

const json = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

function fail(error: unknown) {
  if (error instanceof CityAccessError) return json({ error: error.message }, error.status);
  if (error instanceof SyntaxError) return json({ error: 'Malformed JSON' }, 400);
  return json({ error: 'Service unavailable' }, 503);
}

function validKey(req: NextRequest): string {
  const key = req.headers.get('idempotency-key') || '';
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{15,127}$/.test(key))
    throw new CityAccessError(400, 'Invalid idempotency key');
  return key;
}

function readVersion(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1)
    throw new CityAccessError(400, 'Invalid activity version');
  return value;
}

async function mutate(req: NextRequest, context: { params: Promise<{ id: string }> }, action: Action) {
  if (process.env.CITY_CRM_ENABLED !== 'true') return json({ error: 'CRM disabled' }, 503);
  try {
    const userId = await getVerifiedCityUserId(req);
    if (!userId) return json({ error: 'Unauthorized' }, 401);
    if (req.headers.get('origin') !== process.env.BETTER_AUTH_URL)
      return json({ error: 'Invalid origin' }, 403);
    if (!(req.headers.get('content-type') || '').startsWith('application/json'))
      return json({ error: 'JSON required' }, 415);
    if (Number(req.headers.get('content-length') || 0) > 16000)
      return json({ error: 'Payload too large' }, 413);
    const { id } = await context.params;
    if (!uuidRe.test(id)) return json({ error: 'Invalid activity ID' }, 400);
    const key = validKey(req);
    const parsed: unknown = await req.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
      return json({ error: 'Invalid JSON body' }, 400);
    const body = parsed as Record<string, unknown>;
    const version = readVersion(body.version);

    let desired: { lead_id: string; kind: 'call' | 'message'; outcome: Outcome; note: string | null } | null = null;
    if (action === 'edit') {
      if (typeof body.lead_id !== 'string' || !uuidRe.test(body.lead_id))
        return json({ error: 'Invalid Lead ID' }, 400);
      if (!outcomes.includes(body.outcome as Outcome))
        return json({ error: 'Invalid outcome' }, 400);
      if (body.note !== null && body.note !== undefined && typeof body.note !== 'string')
        return json({ error: 'Invalid note' }, 400);
      const note = typeof body.note === 'string' ? body.note.trim() : '';
      if (note.length > 1000) return json({ error: 'Note too long' }, 400);
      const outcome = body.outcome as Outcome;
      desired = {
        lead_id: body.lead_id, outcome, note: note || null,
        kind: outcome === 'SMS / Email' ? 'message' : 'call'
      };
    }

    const requestPayload = action === 'edit'
      ? { version, ...desired }
      : { version };

    const result = await withCityTenant(userId, req.headers.get('x-city-organization-id'), 'write',
      async (client, organizationId) => {
        // Idempotent retry of a successful edit/delete: don't mutate twice.
        const prior = await client.query(
          'SELECT activity_id,action,request_payload FROM city_crm.activity_changes WHERE organization_id=$1 AND idempotency_key=$2',
          [organizationId, key]
        );
        if (prior.rows.length) {
          const previous = prior.rows[0];
          const request = previous.request_payload as Record<string, unknown>;
          const sameRequest = action === 'delete'
            ? request.version === version
            : request.version === version &&
              request.lead_id === desired?.lead_id &&
              request.kind === desired?.kind &&
              request.outcome === desired?.outcome &&
              request.note === desired?.note;
          if (previous.activity_id !== id || previous.action !== action || !sameRequest)
            throw new CityAccessError(409, 'Idempotency key reused');
          return { replayed: true };
        }

        // Lock exactly one live manual activity and refuse audit status events.
        const locked = await client.query<Activity>(
          "SELECT id,lead_id,kind,outcome,note,version,deleted_at FROM city_crm.activities WHERE id=$1 AND organization_id=$2 AND kind IN ('call','message') AND deleted_at IS NULL FOR UPDATE",
          [id, organizationId]
        );
        if (!locked.rows.length) throw new CityAccessError(404, 'Editable activity not found');
        const before = locked.rows[0];
        if (before.version !== version) throw new CityAccessError(409, 'Activity changed; reload');

        if (action === 'edit' && desired) {
          const target = await client.query(
            'SELECT 1 FROM city_crm.leads WHERE id=$1 AND organization_id=$2 AND (deleted_at IS NULL OR id=$3)',
            [desired.lead_id, organizationId, before.lead_id]
          );
          if (!target.rows.length) throw new CityAccessError(404, 'Lead not found');
          if (before.lead_id === desired.lead_id && before.kind === desired.kind &&
              before.outcome === desired.outcome && (before.note ?? null) === desired.note)
            throw new CityAccessError(400, 'Nothing changed');
        }

        const updated = action === 'edit' && desired
          ? await client.query(
              'UPDATE city_crm.activities SET lead_id=$1,kind=$2,outcome=$3,note=$4,version=version+1,edited_at=now(),edited_by=$5 WHERE organization_id=$6 AND id=$7 AND version=$8 AND deleted_at IS NULL RETURNING id,lead_id,kind,outcome,note,version,edited_at,deleted_at',
              [desired.lead_id,desired.kind,desired.outcome,desired.note,userId,organizationId,id,version]
            )
          : await client.query(
              'UPDATE city_crm.activities SET deleted_at=now(),deleted_by=$1,version=version+1 WHERE organization_id=$2 AND id=$3 AND version=$4 AND deleted_at IS NULL RETURNING id,lead_id,kind,outcome,note,version,edited_at,deleted_at',
              [userId,organizationId,id,version]
            );

        if (!updated.rows.length) throw new CityAccessError(409, 'Activity changed; reload');
        const after = updated.rows[0];

        await client.query(
          'INSERT INTO city_crm.activity_changes (organization_id,activity_id,actor_user_id,action,request_payload,before_state,after_state,idempotency_key) VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7::jsonb,$8)',
          [organizationId,id,userId,action,JSON.stringify(requestPayload),
           JSON.stringify(before),JSON.stringify(after),key]
        );
        return { activity: after, replayed: false };
      }
    );

    return json(result);
  } catch (error) {
    return fail(error);
  }
}

export async function PATCH(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  return mutate(req, context, 'edit');
}
export async function DELETE(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  return mutate(req, context, 'delete');
}

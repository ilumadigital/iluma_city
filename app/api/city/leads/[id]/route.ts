import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { CityAccessError, withCityTenant } from '@/lib/city-tenant';
import { getVerifiedCityUserId } from '@/lib/city-session';
import { writeLead } from '@/lib/city-lead-write';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const statuses = ['to_call', 'retry', 'booked', 'qualified', 'lost'] as const;
type Status = (typeof statuses)[number];

const respond = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

function errorResponse(error: unknown) {
  if (error instanceof CityAccessError) return respond({ error: error.message }, error.status);
  if (error instanceof SyntaxError) return respond({ error: 'Malformed JSON' }, 400);
  return respond({ error: 'Service unavailable' }, 503);
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  if (process.env.CITY_CRM_ENABLED !== 'true') return respond({ error: 'CRM disabled' }, 503);

  try {
    const userId = await getVerifiedCityUserId(req);
    if (!userId) return respond({ error: 'Unauthorized' }, 401);
    if (req.headers.get('origin') !== process.env.BETTER_AUTH_URL) return respond({ error: 'Invalid origin' }, 403);
    if (!(req.headers.get('content-type') || '').startsWith('application/json')) return respond({ error: 'JSON required' }, 415);
    if (Number(req.headers.get('content-length') || 0) > 16000) return respond({ error: 'Payload too large' }, 413);

    const { id } = await context.params;
    if (!uuidRe.test(id)) return respond({ error: 'Invalid Lead ID' }, 400);
    const key = req.headers.get('idempotency-key') || '';
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{15,127}$/.test(key)) return respond({ error: 'Invalid idempotency key' }, 400);

    const input: unknown = await req.json();
    if (!input || typeof input !== 'object' || Array.isArray(input)) return respond({ error: 'Invalid JSON body' }, 400);
    const fields = input as Record<string, unknown>;
    if (!statuses.includes(fields.status as Status) || !statuses.includes(fields.expected_status as Status)) {
      return respond({ error: 'Invalid status' }, 400);
    }
    if (fields.version !== undefined && (!Number.isSafeInteger(fields.version) || Number(fields.version) < 1))
      return respond({ error: 'Invalid version' }, 400);
    const next = fields.status as Status;
    const previous = fields.expected_status as Status;
    if (next === 'booked') return respond({ error: 'Contact date and service required' }, 400);
    if (next === previous) return respond({ error: 'Status unchanged' }, 400);

    const result = await withCityTenant(
      userId, req.headers.get('x-city-organization-id'), 'write',
      async (client, organizationId) => {
        // A retry never generates another audit event.
        const existing = await client.query(
          'SELECT lead_id,kind,outcome FROM city_crm.activities WHERE organization_id=$1 AND idempotency_key=$2',
          [organizationId, key]
        );
        if (existing.rows.length) {
          const event = existing.rows[0];
          if (event.lead_id !== id || event.kind !== 'status_change' || event.outcome !== next) {
            throw new CityAccessError(409, 'Idempotency key reused');
          }
          const current = await client.query(
            'SELECT id,status,updated_at FROM city_crm.leads WHERE id=$1 AND organization_id=$2 AND deleted_at IS NULL',
            [id, organizationId]
          );
          if (!current.rows.length) throw new CityAccessError(404, 'Lead not found');
          return { lead: current.rows[0], replayed: true };
        }

        // Optimistic lock ensures that concurrent editors cannot overwrite
        // a status that changed since the user loaded the Leads page.
        const changed = await client.query(
          'UPDATE city_crm.leads SET status=$1,version=version+1,updated_at=now() WHERE id=$2 AND organization_id=$3 AND status=$4 AND client_id IS NULL AND ($5::bigint IS NULL OR version=$5) AND deleted_at IS NULL RETURNING id,status,updated_at',
          [next, id, organizationId, previous, fields.version ?? null]
        );
        if (!changed.rows.length) {
          const check = await client.query(
            'SELECT id FROM city_crm.leads WHERE id=$1 AND organization_id=$2 AND deleted_at IS NULL',
            [id, organizationId]
          );
          throw new CityAccessError(check.rows.length ? 409 : 404, check.rows.length ? 'Lead status changed; reload' : 'Lead not found');
        }

        await client.query(
          "INSERT INTO city_crm.activities (organization_id,lead_id,actor_user_id,kind,outcome,note,idempotency_key) VALUES ($1,$2,$3,'status_change',$4,$5,$6)",
          [organizationId, id, userId, next, `Status: ${previous} → ${next}`, key]
        );
        return { lead: changed.rows[0], replayed: false };
      }
    );

    return respond(result);
  } catch (error) {
    return errorResponse(error);
  }
}

/** Full replacement of the editable business details, not the status. */
export async function PUT(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  return writeLead(req, context, 'edit');
}

/** Logical deletion: retain Lead row and linked history for audit/FKs. */
export async function DELETE(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  return writeLead(req, context, 'delete');
}

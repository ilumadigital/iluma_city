import 'server-only';
import {removeLeadAgenda,finishRemovals} from './city-agenda-remove';
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { CityAccessError, withCityTenant } from '@/lib/city-tenant';
import { getVerifiedCityUserId } from '@/lib/city-session';

type Change = 'edit' | 'delete';
type Details = {
  company_name: string;
  city: string | null;
  phone: string | null;
  source: string | null;
};
type LeadRow = Details & {
  id: string;
  version: number;
  deleted_at: string | null;
};

const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const result = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

function fail(error: unknown) {
  if (error instanceof CityAccessError) return result({ error: error.message }, error.status);
  if (error instanceof SyntaxError) return result({ error: 'Malformed JSON' }, 400);
  return result({ error: 'Service unavailable' }, 503);
}

function requiredName(raw: unknown) {
  if (typeof raw !== 'string') throw new CityAccessError(400, 'Invalid business name');
  const value = raw.trim();
  if (!value || value.length > 200) throw new CityAccessError(400, 'Invalid business name');
  return value;
}

function optionalText(raw: unknown, max: number) {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw !== 'string') throw new CityAccessError(400, 'Invalid field');
  const value = raw.trim();
  if (value.length > max) throw new CityAccessError(400, 'Field too long');
  return value || null;
}

function requestKey(req: NextRequest) {
  const key = req.headers.get('idempotency-key') || '';
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{15,127}$/.test(key))
    throw new CityAccessError(400, 'Invalid idempotency key');
  return key;
}

function getVersion(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1)
    throw new CityAccessError(400, 'Invalid Lead version');
  return value;
}

export async function writeLead(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
  action: Change
) {
  if (process.env.CITY_CRM_ENABLED !== 'true') return result({ error: 'CRM disabled' }, 503);

  try {
    const userId = await getVerifiedCityUserId(req);
    if (!userId) return result({ error: 'Unauthorized' }, 401);
    if (req.headers.get('origin') !== process.env.BETTER_AUTH_URL)
      return result({ error: 'Invalid origin' }, 403);
    if (!(req.headers.get('content-type') || '').startsWith('application/json'))
      return result({ error: 'JSON required' }, 415);
    if (Number(req.headers.get('content-length') || 0) > 16000)
      return result({ error: 'Payload too large' }, 413);
    const { id } = await context.params;
    if (!uuidRe.test(id)) return result({ error: 'Invalid Lead ID' }, 400);
    const key = requestKey(req);
    const parsed: unknown = await req.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
      return result({ error: 'Invalid JSON body' }, 400);

    const data = parsed as Record<string, unknown>;
    const version = getVersion(data.version);
    const details: Details | null = action === 'edit' ? {
      company_name: requiredName(data.company_name),
      city: optionalText(data.city, 120),
      phone: optionalText(data.phone, 60),
      source: optionalText(data.source, 120)
    } : null;
    const google=data.google===true;
    const payload = details ? { version, ...details } : { version,google };

    const changed = await withCityTenant(
      userId, req.headers.get('x-city-organization-id'), 'write',
      async (client, organizationId) => {
        // Successful retries never create another revision or audit record.
        const prior = await client.query(
          'SELECT lead_id,actor_user_id,action,request_payload FROM city_crm.lead_changes WHERE organization_id=$1 AND idempotency_key=$2',
          [organizationId, key]
        );
        if (prior.rows.length) {
          const earlier = prior.rows[0];
          const p = earlier.request_payload as Record<string, unknown>;
          const same = p.version === version && (action === 'delete' ? (p.google===true)===google :
            (p.company_name === details?.company_name && p.city === details?.city &&
             p.phone === details?.phone && p.source === details?.source));
          if (earlier.lead_id !== id || earlier.action !== action ||
              earlier.actor_user_id !== userId || !same)
            throw new CityAccessError(409, 'Idempotency key reused');
          return { replayed: true };
        }

        // Lock the active record to serialize edits and archive operations.
        const rows = await client.query<LeadRow>(
          'SELECT id,company_name,city,phone,source,version,deleted_at FROM city_crm.leads WHERE id=$1 AND organization_id=$2 AND deleted_at IS NULL FOR UPDATE',
          [id, organizationId]
        );
        if (!rows.rows.length) throw new CityAccessError(404, 'Active Lead not found');
        const before = rows.rows[0];
        if (before.version !== version) throw new CityAccessError(409, 'Lead changed; reload');

        if (details && before.company_name === details.company_name &&
            before.city === details.city && before.phone === details.phone &&
            before.source === details.source) {
          throw new CityAccessError(400, 'Nothing changed');
        }

        const jobs=details?[]:await removeLeadAgenda(client,organizationId,id,google);
        const updated = details
          ? await client.query(
              'UPDATE city_crm.leads SET company_name=$1,city=$2,phone=$3,source=$4,version=version+1,updated_at=now(),edited_at=now(),edited_by=$5 WHERE id=$6 AND organization_id=$7 AND version=$8 AND deleted_at IS NULL RETURNING id,company_name,city,phone,source,status,version,updated_at,deleted_at',
              [details.company_name,details.city,details.phone,details.source,userId,id,organizationId,version]
            )
          : await client.query(
              'UPDATE city_crm.leads SET deleted_at=now(),deleted_by=$1,version=version+1,updated_at=now() WHERE id=$2 AND organization_id=$3 AND version=$4 AND deleted_at IS NULL RETURNING id,company_name,city,phone,source,status,version,updated_at,deleted_at',
              [userId,id,organizationId,version]
            );
        if (!updated.rows.length) throw new CityAccessError(409, 'Lead changed; reload');

        const after = updated.rows[0];
        await client.query(
          'INSERT INTO city_crm.lead_changes (organization_id,lead_id,actor_user_id,action,request_payload,before_state,after_state,idempotency_key) VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7::jsonb,$8)',
          [organizationId,id,userId,action,JSON.stringify(payload),
           JSON.stringify(before),JSON.stringify(after),key]
        );
        return { lead: after, replayed: false,org:organizationId,jobs };
      }
    );
    if(changed.org && changed.jobs){
      const pending=!await finishRemovals(userId,changed.org,changed.jobs);
      return result({lead:changed.lead,replayed:false,pending});
    }
    return result(changed);
  } catch (error) {
    return fail(error);
  }
}

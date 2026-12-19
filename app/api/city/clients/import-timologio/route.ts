import { randomUUID } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { getVerifiedCityUserId } from '@/lib/city-session';
import { CityAccessError, withCityTenant } from '@/lib/city-tenant';
import {
  MAX_TIMOLOGIO_CLIENTS, planTimologioImport,
  type ExistingBillingClient, type TimologioClient
} from '@/lib/timologio-clients';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

const json = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

async function readBody(req: NextRequest): Promise<Record<string, unknown>> {
  if (!req.body) throw new CityAccessError(400, 'Invalid import JSON');
  if (Number(req.headers.get('content-length')) > MAX_BODY_BYTES)
    throw new CityAccessError(413, 'Import payload too large');
  const reader = req.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0;
  let body = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_BODY_BYTES) {
        void reader.cancel().catch(() => {});
        throw new CityAccessError(413, 'Import payload too large');
      }
      body += decoder.decode(value, { stream: true });
    }
    const data: unknown = JSON.parse(body + decoder.decode());
    if (!data || typeof data !== 'object' || Array.isArray(data))
      throw new CityAccessError(400, 'Invalid import JSON');
    return data as Record<string, unknown>;
  } catch (error) {
    if (error instanceof CityAccessError) throw error;
    throw new CityAccessError(400, 'Invalid import JSON');
  } finally {
    reader.releaseLock();
  }
}

type Selection = { row: number; clientId: string | null };

function readSelections(input: unknown, rowCount: number): Selection[] {
  if (!Array.isArray(input) || !input.length || input.length > rowCount)
    throw new CityAccessError(400, 'Invalid import selection');
  const chosen = new Set<number>();
  return input.map((value: unknown) => {
    if (!value || typeof value !== 'object' || Array.isArray(value))
      throw new CityAccessError(400, 'Invalid import selection');
    const { row, clientId } = value as Record<string, unknown>;
    if (typeof row !== 'number' || !Number.isInteger(row) || row < 0 || row >= rowCount ||
        chosen.has(row) || (clientId !== null && (typeof clientId !== 'string' || !uuid.test(clientId))))
      throw new CityAccessError(400, 'Invalid import selection');
    chosen.add(row);
    return { row, clientId: clientId as string | null };
  });
}

type ApprovedClient = TimologioClient & { clientId: string | null; createKey: string | null };

export async function POST(req: NextRequest) {
  if (process.env.CITY_CRM_ENABLED !== 'true') return json({ error: 'CRM disabled' }, 503);
  try {
    const userId = await getVerifiedCityUserId(req);
    if (!userId) return json({ error: 'Unauthorized' }, 401);
    if (req.headers.get('origin') !== process.env.BETTER_AUTH_URL) return json({ error: 'Invalid origin' }, 403);
    if (req.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json')
      return json({ error: 'JSON required' }, 415);
    const body = await readBody(req);
    const commit = body.mode === 'commit';
    const raw = body.rows;
    if ((!commit && body.mode !== 'preview') || !Array.isArray(raw) || !raw.length ||
        raw.length > MAX_TIMOLOGIO_CLIENTS || !raw.every(Array.isArray))
      return json({ error: 'Invalid import rows' }, 400);
    const selected = commit ? readSelections(body.selected, raw.length) : [];

    const result = await withCityTenant(userId, req.headers.get('x-city-organization-id'), commit ? 'write' : 'read',
      async (db, org, role) => {
        if (role !== 'owner' && role !== 'admin') throw new CityAccessError(403, 'Requires CITY owner/admin');
        if (commit) await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [org]);
        const existing = await db.query<ExistingBillingClient>(
          'SELECT c.id,c.name,c.city,c.deleted_at IS NOT NULL AS archived, ' +
          'b.timologio_customer_code AS code,b.vat_country AS "vatCountry",b.vat_number AS "vatNumber" ' +
          'FROM city_crm.clients c LEFT JOIN city_crm.client_billing_profiles b ' +
          'ON b.organization_id=c.organization_id AND b.client_id=c.id WHERE c.organization_id=$1',
          [org]
        );
        const plan = planTimologioImport(raw, existing.rows);
        if (!commit) return { plan };

        const approved: ApprovedClient[] = [];
        for (const decision of selected) {
          const entry = plan[decision.row];
          if (entry.status === 'existing') continue;
          if (!entry.client || (entry.status !== 'new' && entry.status !== 'link') ||
              decision.clientId !== (entry.match?.id ?? null))
            throw new CityAccessError(409, 'Import preview changed');
          approved.push({
            ...entry.client,
            clientId: decision.clientId,
            createKey: decision.clientId ? null : randomUUID()
          });
        }
        const links = approved.filter(row => row.clientId);
        if (links.length) {
          const locked = await db.query<{ id: string; name: string; city: string | null }>(
            'SELECT id,name,city FROM city_crm.clients WHERE organization_id=$1 AND id=ANY($2::uuid[]) ' +
            'AND deleted_at IS NULL ORDER BY id FOR UPDATE',
            [org, links.map(row => row.clientId)]
          );
          const names = new Map(locked.rows.map(row => [row.id, row]));
          const changed = selected.some(({ row, clientId }) => {
            if (!clientId || plan[row].status !== 'link') return false;
            const previous = plan[row].match;
            const active = names.get(clientId);
            return !active || active.name !== previous?.name || active.city !== previous?.city;
          });
          if (changed) throw new CityAccessError(409, 'Import preview changed');
        }
        const pending = approved.filter(row => row.createKey);
        const created = await db.query<{ id: string; idempotency_key: string }>(
          'INSERT INTO city_crm.clients (organization_id,name,city,idempotency_key,trade_name) ' +
          'SELECT $1,r.name,r.city,r."createKey",r.trade_name FROM jsonb_to_recordset($2::jsonb) ' +
          'AS r(name text,city text,"createKey" text,trade_name text) RETURNING id,idempotency_key',
          [org, JSON.stringify(pending)]
        );
        const clientIds = new Map(created.rows.map(row => [row.idempotency_key, row.id]));
        const profiles = approved.map(row => ({ ...row, clientId: row.clientId ?? clientIds.get(row.createKey!) }));
        await db.query(
          'INSERT INTO city_crm.client_billing_profiles ' +
          '(organization_id,client_id,timologio_customer_code,vat_country,vat_number,billing_address,created_by) ' +
          'SELECT $1,r."clientId",r.code,r."vatCountry",r."vatNumber",r.address,$3 FROM jsonb_to_recordset($2::jsonb) ' +
          'AS r("clientId" uuid,code text,"vatCountry" text,"vatNumber" text,address text)',
          [org, JSON.stringify(profiles), userId]
        );
        await db.query(
          'INSERT INTO city_crm.client_changes ' +
          '(organization_id,client_id,actor_user_id,action,request_payload,before_state,after_state,idempotency_key) ' +
          "SELECT organization_id,id,$3,'create',jsonb_build_object('source','timologio'),'{}'::jsonb," +
          "jsonb_build_object('id',id,'name',name,'city',city,'version',version),idempotency_key " +
          'FROM city_crm.clients WHERE organization_id=$1 AND idempotency_key=ANY($2::text[])',
          [org, pending.map(row => row.createKey), userId]
        );
        return { created: created.rowCount, linked: links.length, alreadyImported: selected.length - approved.length };
      });
    return json(result);
  } catch (error) {
    if (error instanceof CityAccessError) return json({ error: error.message }, error.status);
    if (error && typeof error === 'object' && 'code' in error && error.code === '23505')
      return json({ error: 'Import preview changed' }, 409);
    return json({ error: 'Service unavailable' }, 503);
  }
}

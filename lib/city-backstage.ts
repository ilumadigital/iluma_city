import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { PoolClient } from 'pg';
import { readFinancialWorkspace } from './city-financial-db';
export function backstageConfig() {
  const secret = process.env.CITY_BACKSTAGE_SECRET,
    actor = process.env.CITY_BACKSTAGE_ACTOR,
    org = process.env.CITY_BACKSTAGE_ORG;
  if (
    process.env.CITY_BACKSTAGE_ENABLED !== 'true' ||
    !secret ||
    !actor ||
    !org ||
    !/^[a-f0-9]{64}$/i.test(secret)
  )
    return null;
  return { actor, org, secret };
}
export function signedReference(
  raw: string,
  timestamp: string | null,
  signature: string | null,
  secret: string,
  now = Date.now(),
) {
  if (
    !timestamp ||
    !/^\d{10}$/.test(timestamp) ||
    Math.abs(Math.floor(now / 1000) - Number(timestamp)) > 90 ||
    !signature ||
    !/^v1=[a-f0-9]{64}$/.test(signature)
  )
    return null;
  const expected = createHmac('sha256', Buffer.from(secret, 'hex'))
    .update('POST\n/api/v1/backstage/summary\n' + timestamp + '\n' + raw)
    .digest();
  if (!timingSafeEqual(expected, Buffer.from(signature.slice(3), 'hex'))) return null;
  const ref = JSON.parse(raw)?.reference;
  return typeof ref === 'string' && ref.trim() && ref.length <= 160 ? ref : null;
}
export async function backstageSummary(db: PoolClient, org: string, reference: string) {
  const { rows } = await db.query(
    'SELECT id FROM city_crm.clients WHERE organization_id=$1 AND backstage_reference=$2 AND deleted_at IS NULL LIMIT 2',
    [org, reference],
  );
  if (rows.length !== 1) return null;
  // Versioned Backstage bindings pin both sides of the relationship. A moved
  // reference must never reveal the balance of a different CITY client.
  if (reference.startsWith('bs:')) {
    const binding = /^bs:[a-f0-9]{24}:([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/.exec(reference);
    if (!binding || rows[0].id !== binding[1]) return null;
  }
  const { totals } = await readFinancialWorkspace(db, org, rows[0].id, 0);
  return {
    totals: totals.map(({ currency, open_cents, future_cents, credit_cents }) => ({
      currency,
      open_cents,
      future_cents,
      credit_cents,
    })),
  };
}

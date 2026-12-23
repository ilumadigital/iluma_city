import 'server-only';
import { createHash, createHmac } from 'node:crypto';
import type { PoolClient } from 'pg';
import { linkUrl, paymentPortalConfig, readPublicRequest, verifyPaymentLink } from './city-payment-links';
import { activeOfferLink } from './city-proposals';

type Config = NonNullable<ReturnType<typeof paymentPortalConfig>>;
type Kind = 'sms-offer' | 'sms-payment';

function fingerprint(code: string) {
  return 'sms:v1:' + createHash('sha256').update(code).digest('hex');
}

// Preview is deterministic. A code only resolves after the send has been reserved.
// Store neither the bearer URL nor the SMS in office_events.
export function compact(c: Config, url: string) {
  const code = createHmac('sha256', c.key)
    .update(['CITY SMS v1', c.org, url].join('\n'))
    .digest()
    .subarray(0, 16)
    .toString('base64url');
  return { code, url: c.origin.origin + '/s/' + code, detail: fingerprint(code) };
}

async function currentPayment(db: PoolClient, c: Config, id: string, nonce: string) {
  const r = await readPublicRequest(db, c.org, nonce);
  if (!r || r.requestId !== id || BigInt(r.paidCents) >= BigInt(r.snapshot.amountCents)) return null;
  return linkUrl(nonce, c.org);
}

export async function validateSmsLink(db: PoolClient, org: string, kind: Kind, id: string, input: unknown) {
  const c = paymentPortalConfig();
  if (!c || c.org !== org || typeof input !== 'string' || input.length > 512) return null;
  const nonce = kind === 'sms-payment' ? verifyPaymentLink(input.split('/').pop() || '', c) : null;
  const original =
    kind === 'sms-offer'
      ? await activeOfferLink(db, id, c)
      : nonce
        ? await currentPayment(db, c, id, nonce)
        : null;
  return original && input === original ? compact(c, original) : null;
}

export async function resolveSmsLink(db: PoolClient, c: Config, code: string) {
  const {
    rows: [event],
  } = await db.query<{ kind: Kind; target: string }>(
    `
    SELECT kind,target FROM city_crm.office_events
    WHERE organization_id=$1 AND kind IN ('sms-offer','sms-payment') AND detail=$2
      AND state NOT LIKE 'Σφάλμα · %' LIMIT 1`,
    [c.org, fingerprint(code)],
  );
  if (!event) {
    const row=(await db.query('SELECT url FROM city_crm.message_links WHERE organization_id=$1 AND token=$2 AND expires>now()',[c.org,code])).rows[0];
    if (!row || compact(c,row.url).code!==code) return null;
    const url=new URL(row.url);
    return url.protocol==='https:' && ['iluma.gr','www.iluma.gr'].includes(url.host) && !url.username&&!url.password?url.href:null;
  }
  if (event.kind === 'sms-offer') {
    const url = await activeOfferLink(db, event.target, c);
    return url && compact(c, url).code === code ? url : null;
  }
  const { rows } = await db.query<{ nonce: string }>(
    `
    SELECT nonce FROM city_crm.financial_public_links
    WHERE organization_id=$1 AND request_id=$2 AND revoked_at IS NULL AND expires_at>now()`,
    [c.org, event.target],
  );
  for (const { nonce } of rows) {
    const original = linkUrl(nonce, c.org);
    if (original && compact(c, original).code === code) return currentPayment(db, c, event.target, nonce);
  }
  return null;
}

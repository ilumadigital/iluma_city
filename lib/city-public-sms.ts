import { createHmac } from 'node:crypto';
import type { PoolClient } from 'pg';

type Config = { org: string; key: Buffer; origin: URL };

// These small aliases are exclusively for public ILUMA pages, never for a
// financial document or for login, payment or other bearer links.
export function publicDestination(value: string) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || !['iluma.gr', 'www.iluma.gr'].includes(url.host) ||
        url.username || url.password || /^\/(?=[A-Za-z0-9]*[0-9])[A-Za-z0-9]{6}\/?$/.test(url.pathname)) return null;
    if (url.hash || /\/(?:wp-\w+|login|auth|reset|password|account|my-account|checkout|pay|offers?|private|admin|api)(?:[./_-]|$)/i.test(decodeURIComponent(url.pathname))) return null;
    for (const key of url.searchParams.keys()) {
      if (!/^(?:service|ref|utm_[a-z0-9_]+|gclid|fbclid)$/i.test(key)) return null;
    }
    return url.href;
  } catch {
    return null;
  }
}

// The public site is released independently. Never issue an iluma.gr URL
// until its rewrite has actually been observed. No customer data leaves CITY.
let readiness: { until: number; ready: Promise<boolean> } | undefined;
async function hasRedirect(origin: URL) {
  if (origin.origin !== 'https://city.iluma.gr') return false;
  if (!readiness || readiness.until <= Date.now()) {
    const ready = fetch('https://iluma.gr/Ilm0Gr', {
      method: 'HEAD', redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(1800),
    }).then(response => [301,302,307,308].includes(response.status) &&
      response.headers.get('location') === 'https://city.iluma.gr/s/Ilm0Gr').catch(() => false);
    readiness = { ready, until: Date.now() + 300_000 };
  }
  return readiness.ready;
}

export function publicAlias(c: Config, url: string, attempt = 0) {
  const digest = createHmac('sha256', c.key).update(JSON.stringify(['public-page', c.org, url, attempt])).digest('base64url');
  // A mixed-case slug with a digit won't collide with ordinary page names.
  const slug = digest.replace(/[-_]/g, '').slice(0, 6);
  if (slug.length !== 6 || !/[a-z]/.test(slug) || !/[A-Z]/.test(slug) || !/\d/.test(slug)) return null;
  return slug === 'Ilm0Gr' ? null : slug;
}

export async function planPublicLink(db: PoolClient, c: Config, input: string, planned: Map<string, string>) {
  const url = publicDestination(input);
  if (!url) throw new Error('Unsupported public destination');
  const prefix = await hasRedirect(c.origin) ? 'https://iluma.gr/' : c.origin.origin + '/s/';
  for (let attempt = 0; attempt < 64; attempt++) {
    const code = publicAlias(c, url, attempt);
    if (!code) continue;
    const existing = planned.get(code) ?? (await db.query(
      'SELECT url FROM city_crm.message_links WHERE organization_id=$1 AND token=$2', [c.org, code],
    )).rows[0]?.url;
    if (existing && existing !== url) continue;
    planned.set(code, url);
    return { code, url: prefix + code };
  }
  throw new Error('No available short link');
}

export async function saveMessageLinks(db: PoolClient, org: string, links: Map<string, string>) {
  for (const [code, url] of links) {
    const result = await db.query(
      `INSERT INTO city_crm.message_links AS existing(organization_id,token,url,expires)
       VALUES($1,$2,$3,now()+interval '90 days')
       ON CONFLICT(organization_id,token) DO UPDATE SET expires=excluded.expires
       WHERE existing.url=excluded.url`, [org, code, url],
    );
    if (!result.rowCount) throw new Error('Short link reservation conflict');
  }
}

export async function shortenPublicLinks(db: PoolClient, c: Config, text: string, planned: Map<string, string>) {
  // A copied short link only needs its host and path in SMS.
  text = text.replace(/(?<![\w@./?=&%-])https:\/\/city\.iluma\.gr\/(?:s\/(?:[A-Za-z0-9]{6}|[\w-]{22})|(?:offer|p)\/[\w-]{22})(?=$|[\s,;!.)>])/g, link => link.slice(8));
  const pattern = /(?<![\w@./?=&%-])(?:https:\/\/)?(?:www\.)?iluma\.gr\/[^\s<>"']+/giu;
  let result = '', offset = 0;
  for (const match of text.matchAll(pattern)) {
    const raw = match[0].replace(/[),.!;·]+$/u, '');
    if (/^https:\/\/iluma\.gr\/(?=\w*\d)[A-Za-z0-9]{6}$/.test(raw)) {
      result += text.slice(offset, match.index) + raw.slice(8);
      offset = match.index + raw.length;
      continue;
    }
    const url = publicDestination(/^https:/i.test(raw) ? raw : 'https://' + raw);
    if (!url) continue;
    if (raw.length <= 'iluma.gr/XXXXXX'.length) continue;
    const short = (await planPublicLink(db, c, url, planned)).url.replace(/^https:\/\//, '');
    if (short.length >= raw.length) continue;
    result += text.slice(offset, match.index) + short;
    offset = match.index + raw.length;
  }
  return result + text.slice(offset);
}

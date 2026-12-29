import { createHash } from 'node:crypto';
import { DateTime } from 'luxon';
import { shift } from './city-agenda-fields.ts';
import { renewalSlots, type Renewal } from './city-renewal-calendar.ts';

type Access = { base: string; headers: Record<string, string> };
export type CalendarSource = {
  today: string;
  services: Renewal[];
  retired: { id: string; version: number | null }[];
};
type RemoteEvent = {
  id: string;
  etag?: string;
  status?: string;
  summary?: string;
  start?: { date?: string };
  end?: { date?: string };
  attendees?: unknown[];
  recurrence?: unknown[];
  recurringEventId?: string;
  extendedProperties?: { private?: Record<string, string> };
};

const hash = (...parts: string[]) => createHash('sha256').update(parts.join(':')).digest('hex');
const eventId = (key: string, generation: string, day: string, attempt: string) =>
  hash('city-renewal', key, generation, day, attempt);

// The version changes on renewal and pause/resume. A resumed service must not
// try to reuse IDs which Google retains as cancelled events.
function plan(org: string, source: CalendarSource) {
  const scope = hash('city-renewals-v1', org);
  const versions = new Map<string, number | null>();
  const wanted = new Map<string, { summary: string; start: { date: string }; end: { date: string };
    tag: Record<string, string> }>();
  for (const service of source.services) {
    const key = hash(scope, service.id);
    versions.set(key, service.version);
    for (const { day, title } of renewalSlots(service)) {
      if (day < source.today) continue;
      const version = String(service.version);
      wanted.set(eventId(key, version, day, '0'), {
        summary: title, start: { date: day }, end: { date: shift(day, 1) },
        tag: { cityRenewals: scope, cityService: key, cityVersion: version, cityDay: day },
      });
    }
  }
  for (const service of source.retired) versions.set(hash(scope, service.id), service.version);
  return { scope, versions, wanted };
}

// A complete, scoped listing is the retry log. Never infer a deletion from a
// failed request, a partial page, an event name or an unrecognised service.
export async function mirrorRenewals(access: Access, org: string, source: CalendarSource) {
  const { base, headers } = access;
  const { scope, versions, wanted } = plan(org, source);
  const signal = AbortSignal.timeout(35000);
  const call = (path: string, method = 'GET', body?: unknown, etag?: string) =>
    fetch(base + path, {
      method, signal, cache: 'no-store', redirect: 'error',
      headers: etag ? { ...headers, 'If-Match': etag } : headers,
      body: body ? JSON.stringify(body) : undefined,
    });
  const params = new URLSearchParams({
    privateExtendedProperty: 'cityRenewals=' + scope,
    timeMin: DateTime.fromISO(source.today, { zone: 'Europe/Athens' }).toISO()!,
    maxResults: '2500',
    fields: 'nextPageToken,items(id,etag,status,summary,start,end,attendees(responseStatus),recurrence,recurringEventId,extendedProperties)',
  });
  const remove: RemoteEvent[] = [];
  const update: { event: RemoteEvent; body: object }[] = [];
  const protectedIds = new Set<string>();
  const pages = new Set<string>();
  for (;;) {
    const response = await call('?' + params);
    if (!response.ok) throw Error('Calendar listing failed');
    const page = await response.json() as { items?: RemoteEvent[]; nextPageToken?: string };
    for (const event of page.items ?? []) {
      const tag = event.extendedProperties?.private;
      if (event.status === 'cancelled' || tag?.cityRenewals !== scope) continue;
      const { cityService: key, cityVersion: version, cityDay: day, cityAttempt: attempt } = tag;
      const current = versions.get(key);
      if (current === undefined || !/^\d+$/.test(version) || !/^\d+$/.test(attempt) ||
          event.id !== eventId(key, version, day, attempt)) continue;
      const identity = eventId(key, version, day, '0');
      if (!event.etag || event.attendees?.length || event.recurrence || event.recurringEventId) {
        protectedIds.add(identity);
        continue;
      }
      if (current === null || Number(version) < current) {
        remove.push(event);
        continue;
      }
      const desired = wanted.get(identity);
      if (!desired) continue;
      wanted.delete(identity);
      const { summary, start, end } = desired;
      if (event.summary !== summary || event.start?.date !== start.date || event.end?.date !== end.date)
        update.push({ event, body: { summary, start, end } });
    }
    if (!page.nextPageToken) break;
    if (pages.has(page.nextPageToken)) throw Error('Calendar pagination failed');
    pages.add(page.nextPageToken);
    params.set('pageToken', page.nextPageToken);
  }

  // Bounded writes per worker tick. A partial batch continues from Google's
  // confirmed state on the next tick, also after a lost response or restart.
  let budget = 20;
  let complete = true;
  for (const event of remove) {
    if (!budget--) return false;
    const r = await call('/' + event.id + '?sendUpdates=none', 'DELETE', undefined, event.etag);
    if (r.status === 429 || r.status >= 500) return false;
    if (!r.ok && r.status !== 404 && r.status !== 410) complete = false;
  }
  for (const { event, body } of update) {
    if (!budget--) return false;
    const r = await call('/' + event.id + '?sendUpdates=none', 'PATCH', body, event.etag);
    if (r.status === 429 || r.status >= 500) return false;
    if (!r.ok) complete = false;
  }
  for (const [identity, { tag, summary, start, end }] of wanted) {
    if (protectedIds.has(identity)) continue;
    for (let attempt = 0; ; attempt++) {
      if (!budget--) return false;
      const id = eventId(tag.cityService, tag.cityVersion, tag.cityDay, String(attempt));
      const response = await call('?sendUpdates=none', 'POST', {
        id, summary, start, end, transparency: 'transparent',
        extendedProperties: { private: { ...tag, cityAttempt: String(attempt) } },
      });
      if (response.ok) break;
      if (response.status === 409 && attempt < 3) {
        const existing = await call('/' + id + '?fields=id,status');
        // Retry with a new identity only after a confirmed Google cancellation.
        if (existing.status === 410 || (existing.ok && (await existing.json()).status === 'cancelled')) continue;
      }
      complete = false;
      if (response.status === 429 || response.status >= 500) return false;
      break;
    }
  }
  return complete;
}

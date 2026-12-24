import 'server-only';
import type { PoolClient } from 'pg';
import { DateTime } from 'luxon';
import { appointmentId, calendarAccess, calendarItemId } from './city-calendar';
import { decryptIntegrationCredentials } from './city-settings-crypto';
import type { LeadMeeting } from './city-lead-next';

type Saved = { id: string; lead_id: string | null; client_id: string | null; original: string; due: string; notes: string; stage: string };
type Connection = { encrypted: string; revision: string };
export type Google = {
  id?: string;
  status?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
  htmlLink?: string;
  hangoutLink?: string;
  location?: string;
  conferenceData?: { entryPoints?: { entryPointType?: string; uri?: string }[] };
};
type Update = Pick<LeadMeeting, 'starts' | 'ends' | 'calendar' | 'meet' | 'location'>;
const athens = (iso: string) => DateTime.fromISO(iso, { zone: 'Europe/Athens' }).toMillis();
const meetUrl = (url?: string) => (url && /^https:\/\/meet\.google\.com\//.test(url) ? url : null);
const calendarUrl = (url?: string) =>
  url && /^https:\/\/(?:calendar|www)\.google\.com\//.test(url) ? url : null;

export async function savedMeetings(db: PoolClient, org: string, ids: string[], source: 'client' | 'lead' = 'lead') {
  const {
    rows: [connection],
  } = await db.query<Connection>(
    'SELECT encrypted, updated_at::text AS revision FROM city_crm.calendar_connection WHERE organization_id=$1',
    [org],
  );
  // The original local time forms part of the Google id, even after a reschedule.
  const { rows } = await db.query<Saved & { target: string }>(
    `
    SELECT w.id,w.lead_id,w.client_id,
      ${source === 'client' ? 'c.id' : 'l.id'} AS target,w.stage,w.notes,to_char(w.due_at,'YYYY-MM-DD"T"HH24:MI') AS due,
      coalesce(left(h.snapshot->>'due_at',16),to_char(w.due_at,'YYYY-MM-DD"T"HH24:MI')) AS original
    FROM city_crm.work_items w
    LEFT JOIN city_crm.leads l ON l.organization_id=w.organization_id AND l.id=w.lead_id AND l.deleted_at IS NULL
    LEFT JOIN city_crm.clients c ON c.organization_id=w.organization_id AND c.id=coalesce(w.client_id,l.client_id) AND c.deleted_at IS NULL
    LEFT JOIN city_crm.work_history h ON h.organization_id=w.organization_id AND h.item_id=w.id AND h.version=1
    WHERE w.organization_id=$1 AND w.kind='calendar' AND ${source === 'client' ? 'c.id' : 'l.id'}=ANY($2::uuid[]) AND NOT w.archived
      AND w.due_at IS NOT NULL AND w.stage NOT IN ('Ακυρώθηκε','Χάθηκε')
    ORDER BY abs(extract(epoch FROM w.due_at-(now() AT TIME ZONE 'Europe/Athens'))),w.id`,
    [org, ids],
  );
  return { org, rows, connection };
}

// Only access events created for this exact tenant and original contact. No matching by display name or arbitrary event links.
export function linkedEvent(org: string, row: Saved) {
  const target = row.lead_id || (row.client_id ? 'client:' + row.client_id : null);
  if (!target) return null;
  for (const kind of ['meet', 'visit'] as const) {
    const id = appointmentId(org, target, kind, row.original);
    if (calendarItemId(id) === row.id) return { kind, id };
  }
  return null;
}

export function googleMeeting(event: Google, id: string): Update | null {
  if (event.id !== id) throw Error('Unexpected event');
  if (event.status === 'cancelled') return null;
  const starts = athens(event.start?.dateTime || event.start?.date || '');
  const ends = athens(event.end?.dateTime || event.end?.date || '');
  if (!Number.isFinite(starts) || !Number.isFinite(ends) || ends <= starts)
    throw Error('Missing calendar times');
  const video = event.conferenceData?.entryPoints?.find((entry) => entry.entryPointType === 'video');
  return {
    starts,
    ends,
    calendar: calendarUrl(event.htmlLink),
    meet: meetUrl(event.hangoutLink) ?? meetUrl(video?.uri),
    location: typeof event.location === 'string' ? event.location.trim().slice(0, 512) || null : null,
  };
}

type Entry = { until: number; value: Promise<Update | null | undefined> };
const cache = new Map<string, Entry>();
export const fields =
  'id,status,start,end,htmlLink,location,hangoutLink,conferenceData(entryPoints(entryPointType,uri))';

export async function loadMeetings({ org, rows, connection }: Awaited<ReturnType<typeof savedMeetings>>, fresh=false) {
  const result: Record<string, LeadMeeting[]> = {};
  let access: ReturnType<typeof calendarAccess> | undefined;
  const deadline = Date.now() + 9000;
  let unavailable = false;
  async function get(id: string) {
    if (!connection || unavailable || Date.now() >= deadline) return;
    access ??= calendarAccess(decryptIntegrationCredentials(org, 'calendar', connection.encrypted));
    const { base, headers } = await access;
    if (unavailable || Date.now() >= deadline) return;
    const response = await fetch(base + '/' + id + '?fields=' + encodeURIComponent(fields), {
      method: 'GET',
      headers,
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(Math.max(1, Math.min(4500, deadline - Date.now()))),
    });
    if (response.status === 410 || response.status === 404) return null;
    if (!response.ok) {
      unavailable = true;
      return;
    }
    return googleMeeting(await response.json(), id);
  }
  function lookup(id: string) {
    const key = [org, connection?.revision, id].join(':');
    const hit = cache.get(key);
    if (!fresh && hit && hit.until > Date.now()) return hit.value;
    const entry: Entry = { until: Date.now() + 90000, value: get(id).catch(() => undefined) };
    cache.set(key, entry);
    if (cache.size > 1024) cache.delete(cache.keys().next().value!);
    void entry.value.then((value) => {
      if (value === undefined) entry.until = Date.now() + 30000;
    });
    return entry.value;
  }
  let index = 0;
  async function worker() {
    while (index < rows.length) {
      const row = rows[index++];
      const event = linkedEvent(org, row);
      if (!event) continue;
      const update = await lookup(event.id);
      if (update === null) continue;
      const lines = row.notes.split('\n');
      const calendar = calendarUrl(lines.at(-1));
      const fallback = {
        starts: athens(row.due),
        ends: null,
        calendar,
        meet: meetUrl(lines[0]),
        location: event.kind === 'visit' && calendar ? lines.slice(0, -1).join(' ').trim() || null : null,
        unconfirmed: true,
      };
      const data = update ?? fallback;
      if (!Number.isFinite(data.starts)) continue;
      (result[row.target] ??= []).push({ ...data, kind: event.kind, stage: row.stage });
    }
  }
  await Promise.all(Array.from({ length: Math.min(rows.length, 4) }, worker));
  return result;
}

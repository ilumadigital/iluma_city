import 'server-only';
import { DateTime } from 'luxon';
import type { PoolClient } from 'pg';
import { CityAccessError } from './city-tenant';
import { activeRenewals, renewalSlots } from './city-renewal-calendar';
import { calendarAccess, contactEvent } from './city-calendar';
import type { OnCancellation } from './city-calendar-cancellations';
import { linkedEvent, googleMeeting, fields, type Google } from './city-lead-meetings';
import { decryptIntegrationCredentials } from './city-settings-crypto';
import { monthGrid, shift, type Slot, type Pending, type Review, type Agenda } from './city-agenda-fields';

export type Work = {
  id: string;
  version: number;
  kind: 'calendar' | 'to-do';
  title: string;
  stage: string;
  lead_id: string | null;
  client_id: string | null;
  due: string;
  original: string;
  calendar_attempt: string | null;
  notes: string;
};
export type Contact = {
  id: string;
  lead_id: string;
  service: string;
  company_name: string;
  contact_on: string;
  callback_at:string|null;callback_phone:string|null;
  google_url: string | null;
  attempts: number;
  busy: boolean;
  activated_at: Date | null;
};
const zone = 'Europe/Athens';
export const workIncludingArchive = `SELECT w.id,w.version,w.kind,w.title,w.stage,w.lead_id,w.client_id,w.notes,h.snapshot->>'calendar_attempt' AS calendar_attempt,
 to_char(w.due_at,'YYYY-MM-DD"T"HH24:MI') AS due,
 coalesce(left(h.snapshot->>'due_at',16),to_char(w.due_at,'YYYY-MM-DD"T"HH24:MI')) AS original
 FROM city_crm.work_items w LEFT JOIN city_crm.work_history h
 ON h.organization_id=w.organization_id AND h.item_id=w.id AND h.version=1
 WHERE w.organization_id=$1 AND w.kind IN ('calendar','to-do')`;
export const workSql = workIncludingArchive + ' AND NOT w.archived';
export const contactSql = `SELECT id,lead_id,service,company_name,contact_on::text,google_url,attempts,callback_phone,to_char(callback_at,'YYYY-MM-DD"T"HH24:MI') AS callback_at,
 lease IS NOT NULL AND sync_after>now() AS busy,activated_at FROM city_crm.lead_followups
 WHERE organization_id=$1 AND cancelled_at IS NULL`;
// Status changes or reschedules can retire a follow-up outside the Calendar UI.
// Preserve its Google entry until a user explicitly chooses to remove it.
export const reviewWhere = `organization_id=$1 AND cancelled_at IS NOT NULL AND attempts>0
 AND sync_after IS NOT NULL AND (lease IS NULL OR sync_after<=now())`;
export async function readAgenda(db: PoolClient, org: string, role: string, month: string, pushDay?: string) {
  if (!/^20\d\d-(0[1-9]|1[012])$/.test(month)) throw new CityAccessError(400, 'Μη έγκυρος μήνας.');
  const days = monthGrid(month),
    start = pushDay ?? days[0],
    end = pushDay ? shift(pushDay, 2) : shift(days[41], 1);
  const editable = ['owner', 'admin', 'sales'].includes(role);
  const connection = editable
    ? (
        await db.query<{ encrypted: string; revision: string }>(
          'SELECT encrypted, updated_at::text AS revision FROM city_crm.calendar_connection WHERE organization_id=$1',
          [org],
        )
      ).rows[0]
    : undefined;
  // A linked entry can move across months in Google. Include all link identities, never match names.
  const work = (
    await db.query<Work>(
      workSql +
        ` AND w.due_at IS NOT NULL AND w.stage NOT IN ('Ακυρώθηκε','Χάθηκε')
 AND ((w.due_at>=$2 AND w.due_at<$3) OR (w.kind='calendar' AND (w.lead_id IS NOT NULL OR w.client_id IS NOT NULL) AND $4))
 ORDER BY w.id`,
      [org, start, end, !!connection],
    )
  ).rows;
  const contacts = (
    await db.query<Contact>(
      contactSql + ` AND ((contact_on>=$2 AND contact_on<$3) OR (google_url IS NOT NULL AND $4)) ORDER BY id`,
      [org, start, end, !!connection],
    )
  ).rows;
  const pending = editable && !pushDay
    ? (
        await db.query<Pending>(
          `SELECT target,kind,removed_at FROM city_crm.calendar_removals
 WHERE organization_id=$1 AND google_id IS NOT NULL AND confirmed_at IS NULL ORDER BY removed_at DESC LIMIT 20`,
          [org],
        )
      ).rows
    : [];
  const reviews = editable && !pushDay
    ? (
        await db.query<Review>(
          `SELECT id,contact_on::text,company_name,service FROM city_crm.lead_followups
  WHERE ${reviewWhere} ORDER BY cancelled_at DESC LIMIT 10`,
          [org],
        )
      ).rows
    : [];
  const renewals = ['owner', 'admin', 'finance'].includes(role)
    ? await activeRenewals(db, org, start, end) : [];
  return { org, start, end, editable, connection, work, contacts, pending, reviews, renewals };
}
type Source = Awaited<ReturnType<typeof readAgenda>>;
type Remote = NonNullable<ReturnType<typeof googleMeeting>> & { allDay: boolean; title?: string };
const cache = new Map<string, { until: number; events: Promise<Map<string, Remote | null>> }>();
async function lookup(data: Source, ids: Set<string>) {
  const { org, start, end, connection } = data;
  if (!connection) throw Error();
  const { base, headers } = await calendarAccess(
    decryptIntegrationCredentials(org, 'calendar', connection.encrypted),
  );
  const query = new URLSearchParams({
    timeMin: DateTime.fromISO(start, { zone }).toISO()!,
    timeMax: DateTime.fromISO(end, { zone }).toISO()!,
    singleEvents: 'true',
    showDeleted: 'true',
    timeZone: zone,
    maxResults: '1000',
    fields: 'nextPageToken,items(summary,' + fields + ')',
  });
  const events = new Map<string, Remote | null>();
  const signal = AbortSignal.timeout(9000);
  for (let page = 0; page < 20; page++) {
    const r = await fetch(base + '?' + query, { headers, signal, redirect: 'error', cache: 'no-store' });
    if (!r.ok) throw Error();
    const body = (await r.json()) as { items?: (Google & { summary?: string })[]; nextPageToken?: string };
    for (const event of body.items ?? []) {
      if (!event.id || !ids.has(event.id)) continue;
      const item = googleMeeting(event, event.id);
      events.set(event.id, item && { ...item, allDay: !!event.start?.date, title: event.summary?.slice(0, 240) });
    }
    if (!body.nextPageToken) return events;
    query.set('pageToken', body.nextPageToken);
  }
  throw Error();
}
function monthEvents(data: Source, ids: Set<string>) {
  const key = [data.org, data.connection?.revision, data.start, data.end].join(':');
  const signature = key + ':' + Array.from(ids).join(',');
  const old = cache.get(signature);
  if (old && old.until > Date.now()) return old.events;
  const events = lookup(data, ids);
  cache.set(signature, { until: Date.now() + 60000, events });
  if (cache.size > 24) cache.delete(cache.keys().next().value!);
  return events;
}
export async function renderAgenda(data: Source, onCancelled?: OnCancellation): Promise<Agenda> {
  const { org, work, contacts, start, end, editable, pending } = data;
  const items: { slot: Slot; remote?: string }[] = [];
  for (const w of work) {
    const event = w.kind === 'calendar' ? linkedEvent(org, w) : null;
    const lines = w.notes.split('\n'),
      url = lines.at(-1) ?? '';
    const day = w.due.slice(0, 10);
    items.push({
      remote: event?.id,
      slot: {
        id: w.id,
        kind: w.kind,
        title: w.title,
        version: w.version,
        stage: w.stage,
        day,
        through: day,
        time: w.due.slice(11),
        end: '',
        type: w.kind === 'to-do' ? 'task' : (event?.kind ?? 'event'),
        linked: !!event,
        calendar: event && /^https:\/\/(calendar|www)\.google\.com\//.test(url) ? url : null,
        location: event?.kind === 'visit' ? lines.slice(0, -1).join(' ') : null,
        meet: event && /^https:\/\/meet\.google\.com\//.test(lines[0]) ? lines[0] : null,
      },
    });
  }
  for (const row of contacts) {
    const event = contactEvent(org, row);
    items.push({
      remote: row.google_url ? event.id : undefined,
      slot: {
        id: row.id,
        version: 1,
        kind: 'contact',
        type: 'contact',
        title: event.summary,
        day: row.contact_on,
        through: row.contact_on,
        time: row.callback_at?.slice(11)??'',
        end: row.callback_at?DateTime.fromISO(row.callback_at,{zone}).plus({minutes:15}).toFormat('HH:mm'):'',
        stage: '',
        linked: !!row.google_url || row.attempts > 0,
        calendar:
          row.google_url && /^https:\/\/(calendar|www)\.google\.com\//.test(row.google_url)
            ? row.google_url
            : null,
        location: null,
        meet: null,
      },
    });
  }
  const ids = new Set(items.flatMap((i) => (i.remote ? [i.remote] : [])));
  const events = ids.size ? await monthEvents(data, ids).catch(() => null) : new Map<string, Remote>();
  // A move or cancellation in Google cannot change a service's contractual dates.
  const slots = data.renewals.flatMap(renewalSlots).filter((slot) => slot.day >= start && slot.day < end);
  const cancelled: { id: string; version: number }[] = [];
  for (const { slot, remote } of items) {
    if (remote && events) {
      const hit = events.get(remote);
      // An absent event can simply have moved out of this window. Only an
      // explicit cancelled status for the linked ID updates the CRM.
      if (hit === null && slot.kind === 'calendar' && slot.stage === 'Ραντεβού')
        cancelled.push({id:slot.id,version:slot.version});
      if (!hit) continue;
      const a = DateTime.fromMillis(hit.starts, { zone }),
        b = DateTime.fromMillis(hit.ends!, { zone });
      Object.assign(slot, {
        starts: hit.starts,
        day: a.toISODate(),
        through: b.minus({ milliseconds: 1 }).toISODate(),
        time: hit.allDay ? '' : a.toFormat('HH:mm'),
        end: hit.allDay ? '' : b.toFormat('HH:mm'),
        calendar: hit.calendar ?? slot.calendar,
        location: hit.location,
        meet: hit.meet,
        title: hit.title || slot.title,
      });
    }
    if (slot.day < end && slot.through >= start) slots.push(slot);
  }
  if (cancelled.length && data.connection && onCancelled)
    await onCancelled(cancelled, data.connection.revision);
  slots.sort(
    (a, b) =>
      a.day.localeCompare(b.day) || a.time.localeCompare(b.time) || a.title.localeCompare(b.title, 'el'),
  );
  return { slots, pending, reviews: data.reviews, editable, offline: !events };
}

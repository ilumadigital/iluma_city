import 'server-only';
import { DateTime } from 'luxon';
import { createHash } from 'node:crypto';
import { CityAccessError } from './city-tenant';

export const mailbox = 'sales@iluma.gr';
export const redirectUri = () => process.env.BETTER_AUTH_URL + '/api/city/calendar';
export const scope = 'openid email https://www.googleapis.com/auth/calendar.events.owned';
export async function exchange(values: Record<string, string>) {
  const result = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams(values),
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  });
  if (!result.ok)
    throw new CityAccessError(
      409,
      'Η εξουσιοδότηση Google έληξε. Σύνδεσε ξανά το sales@iluma.gr στις Διασυνδέσεις.',
    );
  const data = await result.json();
  if (typeof data.access_token !== 'string') throw Error();
  return data;
}

export function appointmentId(org:string, target:string, kind:string, when:string, attempt = 0) {
  // Preserve all existing IDs. Only a confirmed cancellation starts a new attempt.
  const key = [org, target, kind, when];
  if (attempt) key.push(String(attempt));
  return createHash('sha256').update(key.join(':')).digest('hex');
}

export function calendarItemId(eventId:string) {
  return eventId.slice(0,8)+'-'+eventId.slice(8,12)+'-4'+eventId.slice(13,16)+'-8'+eventId.slice(17,20)+'-'+eventId.slice(20,32);
}

export function appointment(input: Record<string, unknown>, org: string, company: string, attempt = 0) {
  const { lead, client, kind, when, guest, location } = input;
  const minutes = Number(input.minutes);
  const zone = 'Europe/Athens';
  const start = DateTime.fromISO(String(when), { zone });
  if (
    !['meet', 'visit'].includes(String(kind)) ||
    typeof kind !== 'string' ||
    !start.isValid ||
    start.toFormat("yyyy-MM-dd'T'HH:mm") !== when ||
    start.getPossibleOffsets().length !== 1 ||
    start.toMillis() < Date.now() - 60000 ||
    ![15, 30, 45, 60, 90, 120].includes(minutes) ||
    (guest !== undefined &&
      (typeof guest !== 'string' ||
        (guest && (!/^[^\s,;@<>]+@[^\s,;@<>]+\.[^\s,;@<>]+$/.test(guest) || guest.length > 254)))) ||
    (kind === 'visit' && (typeof location !== 'string' || !location.trim() || location.length > 240))
  )
    throw new CityAccessError(400, 'Έλεγξε ημερομηνία, ώρα Αθήνας, διάρκεια και στοιχεία πρόσκλησης.');
  const id = appointmentId(org,client ? 'client:' + client : String(lead),kind,String(when),attempt);
  return {
    id,
    summary: (kind === 'meet' ? 'Meet' : 'Ραντεβού') + ' · ' + company,
    start: { dateTime: start.toISO(), timeZone: zone },
    end: { dateTime: start.plus({ minutes }).toISO(), timeZone: zone },
    ...(guest ? { attendees: [{ email: guest }] } : {}),
    ...(kind === 'meet'
      ? {
          conferenceData: {
            createRequest: { requestId: id, conferenceSolutionKey: { type: 'hangoutsMeet' } },
          },
        }
      : { location }),
  };
}

export function contactEvent(
  org: string,
  contact: { id: string; lead_id: string; company_name: string; service: string; contact_on: string; callback_at?:string|null; callback_phone?:string|null },
) {
  const id = createHash('sha256')
    .update(['contact', org, contact.lead_id, contact.id].join(':'))
    .digest('hex');
  if(contact.callback_at){
    const timeZone='Europe/Athens';
    const start=DateTime.fromISO(contact.callback_at,{zone:timeZone});
    return {id,summary:'Επανάκληση - '+[contact.company_name,contact.callback_phone].filter(Boolean).join(', '),
      start:{dateTime:start.toISO()!,timeZone},end:{dateTime:start.plus({minutes:15}).toISO()!,timeZone}};
  }
  return {
    id,
    summary: 'ΕΠΙΚΟΙΝΩΝΙΑ - ' + contact.company_name + ' - ' + contact.service,
    start: { date: contact.contact_on },
    end: {
      date: DateTime.fromISO(contact.contact_on, { zone: 'Europe/Athens' }).plus({ days: 1 }).toISODate()!,
    },
  };
}

export async function calendarAccess(credentials: Record<string, unknown>) {
  const { access_token } = await exchange({
    grant_type: 'refresh_token',
    client_id: String(credentials.client_id),
    client_secret: String(credentials.client_secret),
    refresh_token: String(credentials.refresh_token),
  });
  const base = 'https://www.googleapis.com/calendar/v3/calendars/' + encodeURIComponent(mailbox) + '/events';
  const headers = { Authorization: 'Bearer ' + access_token, 'Content-Type': 'application/json' };
  return { base, headers };
}

type CalendarEvent = ReturnType<typeof appointment> | ReturnType<typeof contactEvent>;
type GoogleEvent = {
  start?: { date?: string; dateTime?: string };
  end?: { date?: string; dateTime?: string };
  summary?: string;
  location?: string;
  attendees?: { email?: string }[];
};
function sameEvent(event: CalendarEvent, data: GoogleEvent) {
  if ('date' in event.start && 'date' in event.end)
    return (
      data.start?.date === event.start.date &&
      data.end?.date === event.end.date &&
      data.summary === event.summary
    );
  return (
    'dateTime' in event.start &&
    'dateTime' in event.end &&
    Date.parse(data.start?.dateTime || '') === Date.parse(event.start.dateTime!) &&
    Date.parse(data.end?.dateTime || '') === Date.parse(event.end.dateTime!) &&
    (data.location || '') === ('location' in event ? event.location : '') &&
    (data.attendees?.[0]?.email || '').toLowerCase() ===
      (('attendees' in event && event.attendees?.[0]?.email) || '').toLowerCase()
  );
}

export async function book(event: CalendarEvent, credentials: Record<string, unknown>) {
  const { base, headers } = await calendarAccess(credentials);
  const send = 'attendees' in event && event.attendees ? 'all' : 'none';
  const call = (url: string, create = false) =>
    fetch(url, {
      method: create ? 'POST' : 'GET',
      headers,
      body: create ? JSON.stringify(event) : undefined,
      signal: AbortSignal.timeout(12000),
      redirect: 'error',
      cache: 'no-store',
    });
  let response = await call(base + '?conferenceDataVersion=1&sendUpdates=' + send, true);
  const existing = response.status === 409;
  if (existing) response = await call(base + '/' + event.id);
  if (!response.ok)
    throw new CityAccessError(
      502,
      'Η Google δεν επιβεβαίωσε το ραντεβού. Έλεγξε το Calendar πριν επαναλάβεις.',
    );
  let data = await response.json();
  if (existing && (data.status === 'cancelled' || !sameEvent(event, data)))
    throw new CityAccessError(
      409,
      'Υπάρχει άλλο συμβάν για αυτή την επαφή και την ίδια ώρα. Έλεγξε το Calendar.',
    );
  if ('conferenceData' in event && data.conferenceData?.createRequest?.status?.statusCode === 'pending') {
    await new Promise((done) => setTimeout(done, 800));
    const next = await call(base + '/' + event.id);
    if (next.ok) data = await next.json();
  }
  if (data.status === 'cancelled')
    throw new CityAccessError(409, 'Το συμβάν ακυρώθηκε στο Google Calendar. Έλεγξε ξανά την κράτηση.');
  if (data.id !== event.id || !/^https:\/\/(calendar|www)\.google\.com\//.test(data.htmlLink)) throw Error();
  if ('conferenceData' in event && data.conferenceData?.createRequest?.status?.statusCode === 'failure')
    throw new CityAccessError(
      409,
      'Το συμβάν δημιουργήθηκε χωρίς σύνδεσμο Meet. Έλεγξε τα δικαιώματα στο Google Calendar.',
    );
  return {
    url: data.htmlLink as string,
    meet: /^https:\/\/meet\.google\.com\//.test(data.hangoutLink) ? (data.hangoutLink as string) : undefined,
  };
}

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

export function appointment(input: Record<string, unknown>, org: string, company: string) {
  const { lead, kind, when, guest, location } = input;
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
  const id = createHash('sha256').update([org, lead, kind, when].join(':')).digest('hex');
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

export async function book(event: ReturnType<typeof appointment>, credentials: Record<string, unknown>) {
  const { access_token } = await exchange({
    grant_type: 'refresh_token',
    client_id: String(credentials.client_id),
    client_secret: String(credentials.client_secret),
    refresh_token: String(credentials.refresh_token),
  });
  const base = 'https://www.googleapis.com/calendar/v3/calendars/' + encodeURIComponent(mailbox) + '/events';
  const headers = { Authorization: 'Bearer ' + access_token, 'Content-Type': 'application/json' };
  const send = event.attendees ? 'all' : 'none';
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
  if (
    existing &&
    (data.status === 'cancelled' ||
      Date.parse(data.start?.dateTime) !== Date.parse(event.start.dateTime!) ||
      Date.parse(data.end?.dateTime) !== Date.parse(event.end.dateTime!) ||
      (data.location || '') !== ('location' in event ? event.location : '') ||
      (data.attendees?.[0]?.email || '').toLowerCase() !== (event.attendees?.[0]?.email || '').toLowerCase())
  )
    throw new CityAccessError(
      409,
      'Υπάρχει άλλο συμβάν για αυτό το lead και την ίδια ώρα. Έλεγξε το Calendar.',
    );
  if ('conferenceData' in event && data.conferenceData?.createRequest?.status?.statusCode === 'pending') {
    await new Promise((done) => setTimeout(done, 800));
    const next = await call(base + '/' + event.id);
    if (next.ok) data = await next.json();
  }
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

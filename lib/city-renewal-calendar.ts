import type { PoolClient } from 'pg';
import { shift, type Slot } from './city-agenda-fields.ts';
import { cityDate } from './city-dates.ts';

export type Renewal = {
  id: string;
  client_id: string;
  version: number;
  kind: 'domain' | 'hosting';
  title: string;
  domain: string;
  next_due_on: string;
  expires_on: string | null;
  reminder_days: number[];
};

// Only project calendar data. Never include contact details, amounts or internal notes.
export async function activeRenewals(db: PoolClient, org: string, start: string, end?: string) {
  return (await db.query<Renewal>(
    `SELECT s.id,s.client_id,s.version,s.kind,s.title,s.domain,s.next_due_on::text,s.expires_on::text,s.reminder_days
       FROM city_crm.financial_subscriptions s
       JOIN city_crm.clients c ON c.organization_id=s.organization_id AND c.id=s.client_id AND c.deleted_at IS NULL
      WHERE s.organization_id=$1 AND s.kind IN ('domain','hosting') AND s.state='active'
        AND (coalesce(s.expires_on,s.next_due_on)>=$2::date OR s.next_due_on>=$2::date)
        AND ($3::date IS NULL OR s.next_due_on-(SELECT max(d) FROM unnest(s.reminder_days) d)<$3::date
             OR s.expires_on<$3::date)
      ORDER BY s.id`,
    [org, start, end ?? null],
  )).rows;
}

// The same schedule drives the CITY month, its daily summary and the Google mirror.
// Payment reminders follow the configured payment day even when expiry is later.
export function renewalSlots(service: Renewal): Slot[] {
  const due = service.next_due_on;
  const expiry = service.expires_on ?? due;
  const name = (service.kind === 'hosting' ? 'Hosting ' : 'Domain ') +
    (service.domain.trim() || service.title).replace(/\s+/gu, ' ').trim();
  const slot = (day: string, title: string): Slot => ({
    kind: 'renewal', type: 'renewal', id: service.id + ':' + day, version: service.version,
    clientId: service.client_id, day, through: day, title, time: '', end: '',
    stage: 'Λήξη υπηρεσίας ' + cityDate(expiry) + (due === expiry ? '' : ' · Πληρωμή ' + cityDate(due)),
    linked: false, calendar: null, location: null, meet: null,
  });
  const result = [slot(expiry, 'Ανανέωση ' + name)];
  if (due !== expiry) result.push(slot(due, 'Πληρωμή ' + name));
  for (const days of new Set(service.reminder_days)) {
    if (days <= 0) continue;
    const when = days === 1 ? 'Σε 1 μέρα ' : 'Σε ' + days + ' μέρες ';
    result.push(slot(shift(due, -days), when + (due === expiry ? '' : 'πληρωμή ') + name));
  }
  return result;
}

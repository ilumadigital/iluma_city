import type { LeadMeeting } from './city-lead-next';
import { athensDay } from './city-live-fields.ts';
export type AgendaKind = 'contact' | 'calendar' | 'to-do';
export type Slot = {
  id: string;
  kind: AgendaKind | 'renewal';
  clientId?: string;
  version: number;
  title: string;
  type: 'meet' | 'visit' | 'task' | 'contact' | 'event' | 'renewal';
  day: string;
  through: string;
  time: string;
  starts?: number;
  end: string;
  stage: string;
  linked: boolean;
  location: string | null;
  meet: string | null;
  calendar: string | null;
};
export type Pending = { kind: AgendaKind; target: string; removed_at: string };
export type Review = { id: string; contact_on: string; company_name: string; service: string };
export type Agenda = {
  reviews: Review[];
  slots: Slot[];
  pending: Pending[];
  offline: boolean;
  editable: boolean;
};
export const shift = (day: string, n: number) =>
  new Date(Date.parse(day) + 86400000 * n).toISOString().slice(0, 10);
export function monthGrid(month: string) {
  const first = month + '-01';
  const start = shift(first, -((new Date(first).getUTCDay() + 6) % 7));
  return Array.from({ length: 42 }, (_, i) => shift(start, i));
}
export function eventUntil(item: LeadMeeting) {
  // If Google can't confirm a duration, do not guess an end time.
  if (item.ends !== null) return item.ends;
  const tomorrow = shift(athensDay(new Date(item.starts)), 1);
  const midnight = Date.parse(tomorrow + 'T00:00:00Z');
  const localHour = Number(
    new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Athens', hour: '2-digit', hourCycle: 'h23' }).format(
      midnight,
    ),
  );
  return midnight - localHour * 3600000;
}
export function bookingUntil(items: LeadMeeting[], now: number) {
  return items
    .filter((e) => !e.stage || e.stage === 'Ραντεβού')
    .reduce((end, item) => Math.max(end, eventUntil(item)), now);
}

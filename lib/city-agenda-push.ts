import { DateTime } from 'luxon';
import type { Slot } from './city-agenda-fields';
import type { PushFacts } from './city-push-fields';

const zone = 'Europe/Athens';
type AgendaPush = {
  kind: 'agenda' | 'event';
  ref: string;
  due: string;
  expires: number;
  facts: PushFacts;
};

// A short catch-up window tolerates delayed ticks without a midday replay.
// Keep the original instant of a Google appointment across the autumn clock change.
export function agendaPushes(slots: Slot[], now: number): AgendaPush[] {
  const local = DateTime.fromMillis(now, { zone });
  const today = local.toISODate()!;
  const morning = local.startOf('day').set({ hour: 10 }).toMillis();
  const events: AgendaPush[] = [];
  let count = 0;
  function add(kind: AgendaPush['kind'], ref: string, due: number, facts: PushFacts) {
    const expires = due + 15 * 60000;
    if (due <= now && now < expires)
      events.push({ kind, ref, due: new Date(due).toISOString(), expires, facts });
  }
  for (const slot of slots) {
    if (slot.kind === 'calendar' && slot.stage !== 'Ραντεβού') continue;
    if (slot.kind === 'to-do' && slot.stage === 'Ολοκληρώθηκε') continue;
    if (slot.day <= today && today <= slot.through) count++;
    if (!slot.time) continue;
    const start = slot.starts ?? DateTime.fromISO(slot.day + 'T' + slot.time, { zone }).toMillis();
    // A contact summary can contain a phone number. Leave this off the lock screen.
    add('event', [slot.kind, slot.id, start].join(':'), start - 30 * 60000, {
      eventTime: slot.time, eventTitle: slot.kind === 'contact' ? 'Επικοινωνία με lead' : slot.title,
    });
  }
  if (count) add('agenda', today, morning, { eventCount: String(count) });
  return events;
}

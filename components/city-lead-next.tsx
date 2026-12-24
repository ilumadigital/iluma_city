'use client';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { bookingUntil } from '@/lib/city-agenda-fields';
import { leadNext, meetingTime, type LeadMeeting, type NextAction } from '@/lib/city-lead-next';
import { CitySymbol, type SymbolName } from './city-symbol';
import { leadCall } from '@/lib/city-lead-contact';
import { LeadTimer } from './city-lead-actions';

type Lead = Parameters<typeof leadNext>[0] & {
  id: string;
  company_name: string;
  phone: string | null;
  last_contact: string | null;
  has_meeting: boolean;
};
type Agenda = Record<string, LeadMeeting[]>;

// Keep Google I/O off the critical path of loading, editing and filtering leads.
export function useLeadAgenda(leads: Lead[], enabled: boolean) {
  return useContactAgenda(leads.filter((l) => l.has_meeting && l.status !== 'lost').map(l=>l.id).join(','), 'lead', enabled, leads);
}

export function useContactAgenda(ids: string, source:'lead'|'client', enabled: boolean, revision: unknown) {
  const [agenda, setAgenda] = useState<Agenda>({});
  const checked = useRef('');
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    if (!enabled || !ids.length) {
      checked.current = '';
      setAgenda({});
      setOffline(false);
      return;
    }
    const requestKey = source + ':' + ids;
    const abort = new AbortController();
    let pending = false;
    let refreshAgain = false;
    let timer: ReturnType<typeof setTimeout>;
    let focusTimer: ReturnType<typeof setTimeout>;
    async function read(fresh = false) {
      if (document.hidden || abort.signal.aborted) return;
      if (pending) {
        refreshAgain ||= fresh;
        return;
      }
      clearTimeout(timer);
      pending = true;
      let delay = 30000;
      try {
        const query = new URLSearchParams({ source, ids });
        if (fresh) query.set('fresh', '1');
        const response = await fetch('/api/city/leads/appointments?' + query, {
          cache: 'no-store',
          signal: abort.signal,
          credentials: 'same-origin',
        });
        if (!response.ok) throw Error();
        const result: Agenda = await response.json();
        if (!abort.signal.aborted) {
          if (fresh && !refreshAgain) checked.current = requestKey;
          setAgenda(Object.fromEntries(ids.split(',').map((id) => [id, result[id] ?? []])));
          setOffline(false);
          const now = Date.now();
          if (!Object.values(result).some(events => bookingUntil(events, now) > now)) delay = 120000;
        }
      } catch {
        if (!abort.signal.aborted) setOffline(true);
      } finally {
        pending = false;
        if (!abort.signal.aborted) {
          const force = refreshAgain;
          refreshAgain = false;
          timer = setTimeout(() => void read(force), force ? 0 : delay);
        }
      }
    }
    // Calendar commonly opens in a different tab or app. Coalesce focus and
    // visibility notifications, and never let a slow earlier request win.
    function resume() {
      if (document.hidden) return;
      checked.current = '';
      clearTimeout(focusTimer);
      focusTimer = setTimeout(() => void read(true), 120);
    }
    void read(checked.current !== requestKey);
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('focus', resume);
    window.addEventListener('online', resume);
    return () => {
      clearTimeout(timer);
      clearTimeout(focusTimer);
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('focus', resume);
      window.removeEventListener('online', resume);
      abort.abort();
    };
  }, [ids, source, enabled, revision]);
  return { agenda, offline };
}

const icons: Record<NextAction['action'], SymbolName> = {
  call: 'contact-round',
  client: 'users',
  convert: 'users',
  calendar: 'calendar-days',
  visit: 'calendar-days',
  meet: 'calendar-days',
  schedule: 'calendar-days',
  notes: 'notebook-pen',
  none: 'circle-check',
};
export function MeetingLinks({ item, now }: { item: LeadMeeting; now: number }) {
  const title = item.kind === 'meet' ? 'Meet' : 'Ραντεβού';
  const live = item.starts <= now && item.ends !== null && item.ends > now;
  const place = item.location;
  const directMap =
    place &&
    /^https:\/\/(?:maps\.app\.goo\.gl\/|maps\.google\.com\/|(?:www\.)?google\.com\/maps\/)/i.test(place);
  const maps = directMap
    ? place
    : place
      ? 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(place)
      : null;
  return (
    <div className="lead-agenda">
      <strong>
        {title} · {meetingTime(item.starts)}
      </strong>
      {live && <span>Σε εξέλιξη</span>}
      {item.meet && (
        <a href={item.meet} target="_blank" rel="noopener noreferrer">
          Μπες στο Meet <CitySymbol name="arrow-up-right" size={15} />
        </a>
      )}
      {place && maps && (
        <a href={maps} target="_blank" rel="noopener noreferrer" title="Διαδρομή στους Χάρτες Google">
          {directMap ? 'Χάρτης' : place} <CitySymbol name="arrow-up-right" size={15} />
        </a>
      )}
      {item.calendar && (
        <a href={item.calendar} target="_blank" rel="noopener noreferrer">
          Calendar <CitySymbol name="arrow-up-right" size={15} />
        </a>
      )}
      {item.unconfirmed && <span>Δεν επιβεβαιώθηκε η ενημέρωση από την Google.</span>}
    </div>
  );
}

export function LeadHeader({
  lead,
  offset,
  events,
  offline,
  pending,
  act,
}: {
  lead: Lead;
  offset: number;
  events?: LeadMeeting[];
  offline: boolean;
  pending: boolean;
  act: (next: NextAction) => void;
}) {
  const [tick, refresh] = useState(0);
  const now = Date.now() + offset;
  // Schedule only meaningful transitions. The separate countdown ticks every second.
  useEffect(() => {
    const current = Date.now() + offset;
    const boundaries = (events ?? []).flatMap((e) => [e.starts, e.ends ?? 0]);
    if (lead.status === 'retry')
      boundaries.push(Date.parse(lead.call_started_at || lead.timer_started_at || lead.created_at) + 1800000);
    const delay = Math.min(...boundaries.filter((n) => n > current)) - current;
    if (!Number.isFinite(delay)) return;
    const timer = setTimeout(() => refresh((n) => n + 1), Math.min(2147483647, delay + 5));
    return () => clearTimeout(timer);
  }, [lead, offset, events, tick]);
  const active = !lead.client_id && (lead.status === 'to_call' || lead.status === 'retry');
  const { next: suggestion, meeting } = leadNext(lead, events ?? [], now);
  const next: NextAction =
    pending && !suggestion.vat && !lead.client_id
      ? { label: 'Έλεγχος Calendar…', action: 'none' }
      : suggestion;
  const href = next.action === 'call' && lead.phone
    ? lead.status === 'retry' ? leadCall(lead.phone)?.href : 'tel:' + lead.phone.replace(/[^\d+]/g, '')
    : null;
  const label = (
    <>
      {next.label}
      {next.detail && <span>{next.detail}</span>}
    </>
  );
  return (
    <div className="lead-head">
      <div className="lead-name">
        <span>Επιχείρηση</span>
        <b>{lead.company_name}</b>
        <small>{new Date(lead.created_at).toLocaleDateString('el-GR', { timeZone: 'Europe/Athens' })}</small>
        {lead.last_contact && (
          <small>
            Τελευταία επικοινωνία ·{' '}
            {new Date(lead.last_contact).toLocaleString('el-GR', { timeZone: 'Europe/Athens' })}
          </small>
        )}
      </div>
      {active && <LeadTimer created={lead.timer_started_at || lead.created_at} offset={offset} />}
      <div className="lead-next" data-action={next.action}>
        <div className="lead-next-title">
          <CitySymbol name={icons[next.action]} size={16} />
          What's Next
        </div>
        {(next.action !== 'calendar' || (meeting?.unconfirmed && meeting.starts <= now)) &&
          (href ? (
            <a className="lead-suggestion" href={href} target={href.startsWith('https:') ? '_blank' : undefined} rel="noopener noreferrer">
              {label}
              <CitySymbol name="arrow-up-right" size={16} />
            </a>
          ) : next.action === 'client' ? (
            <Link className="lead-suggestion" href={'/clients/' + lead.client_id}>
              {label}
              <CitySymbol name="arrow-right" size={16} />
            </Link>
          ) : ['call', 'none', 'calendar'].includes(next.action) ? (
            <strong className="lead-suggestion">{label}</strong>
          ) : (
            <button className="lead-suggestion" type="button" onClick={() => act(next)}>
              {label}
              <CitySymbol name="arrow-right" size={16} />
            </button>
          ))}
        {meeting && <MeetingLinks item={meeting} now={now} />}
        {offline && lead.has_meeting && <span>Ο έλεγχος του Calendar δεν ολοκληρώθηκε.</span>}
      </div>
    </div>
  );
}

export function BookLead({
  action,
  events,
  offset,
  disabled,
  loading,
  open,
  icon,
}: {
  action: 'Meet' | 'Ραντεβού';
  events?: LeadMeeting[];
  offset: number;
  disabled: boolean;
  loading: boolean;
  open: () => void;
  icon?: SymbolName;
}) {
  const [tick, advance] = useState(0);
  const now = Date.now() + offset;
  const until = bookingUntil(events ?? [], now);
  const locked = until > now;
  useEffect(() => {
    if (!locked) return;
    const timer = setTimeout(
      () => advance((t) => t + 1),
      Math.min(2147483647, Math.max(1, until - Date.now() - offset + 10)),
    );
    return () => clearTimeout(timer);
  }, [tick, until, offset, locked]);
  return (
    <button
      type="button"
      disabled={disabled || loading || locked}
      title={
        locked
          ? 'Νέα συνάντηση μετά τη λήξη · ' + meetingTime(until)
          : loading
            ? 'Έλεγχος Calendar…'
            : undefined
      }
      className={'button ' + (action === 'Meet' ? 'button-green' : 'button-outline')}
      onClick={open}
    >
      {icon && <CitySymbol name={icon} size={17} />}{action}
    </button>
  );
}

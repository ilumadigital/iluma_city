'use client';
import { cityDate, cityTimestamp } from '@/lib/city-dates';
import { useEffect, useState, type ReactNode } from 'react';
import { monthGrid, type Slot, type Agenda, type Pending, type Review } from '@/lib/city-agenda-fields';
import { athensDay } from '@/lib/city-live-fields';
import { useLiveVersion } from './city-live';
import { CitySymbol } from './city-symbol';
import { CityEditor } from './city-editor';

const types = { meet: 'Meet', visit: 'Ραντεβού', contact: 'Επικοινωνίες', event: 'Συμβάντα', task: 'To Do', renewal: 'Ανανεώσεις' };
const labels = ['Δευ', 'Τρί', 'Τετ', 'Πέμ', 'Παρ', 'Σάβ', 'Κυρ'];
const weekday = new Intl.DateTimeFormat('el-GR', { timeZone: 'UTC', weekday: 'long' });
const dayLabel = (iso: string) => weekday.format(new Date(iso)) + ' ' + cityDate(iso);
const monthFmt = new Intl.DateTimeFormat('el-GR', { timeZone: 'UTC', month: 'long', year: 'numeric' });
const timeOf = (s: Slot) => (s.time ? s.time + (s.end ? ' – ' + s.end : '') : 'Όλη την ημέρα');
const path = '/api/city/calendar/month';
const identity = (s: Slot) => s.kind + s.id;
const calendarDay = (slot: Slot, day: string) => slot.day <= day && slot.through >= day;

function RetiredContact({
  item,
  busy,
  submit,
}: {
  item: Review;
  busy: boolean;
  submit: (google: boolean) => void;
}) {
  const [google, set] = useState(false);
  return (
    <div className="agenda-review">
      <strong>
        Ακυρώθηκε στο CRM · {item.company_name} · {item.service} ·{' '}
        {item.contact_on.split('-').reverse().join('/')}
      </strong>
      <label className="agenda-check">
        <input type="checkbox" checked={google} disabled={busy} onChange={(e) => set(e.target.checked)} />
        Διαγραφή και από το Google Calendar
      </label>
      <button
        type="button"
        className={'button ' + (google ? 'button-red' : 'button-outline')}
        disabled={busy}
        onClick={() => submit(google)}
      >
        {google ? 'Διαγραφή από Google' : 'Διατήρηση στην Google'}
      </button>
    </div>
  );
}

export function CityCalendar({ work, finance }: { work: ReactNode; finance: ReactNode }) {
  const today = athensDay(new Date());
  const [day, select] = useState(today);
  const month = day.slice(0, 7);
  const [view, change] = useState('Μήνας');
  const [data, show] = useState<Agenda & { month: string }>();
  const [filter, setFilter] = useState('');
  const [selected, open] = useState<Slot>();
  const [busy, lock] = useState(false);
  const [error, fail] = useState('');
  const [message, tell] = useState('');
  const [reason, explain] = useState('');
  const [google, include] = useState(false);
  const [revision, reload] = useState(0);
  const live = useLiveVersion('leads work day settings subscriptions clients');
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (['find', 'lead', 'archived'].some((key) => params.has(key))) change('Διαχείριση');
  }, []);
  useEffect(() => {
    if (view !== 'Μήνας') return;
    const ctl = new AbortController();
    async function load() {
      if (document.hidden) return;
      try {
        const r = await fetch(path + '?month=' + month, { cache: 'no-store', signal: ctl.signal });
        if (!r.ok) throw Error();
        const entries = await r.json();
        if (!ctl.signal.aborted) {
          show({ ...entries, month });
          fail('');
        }
      } catch {
        if (!ctl.signal.aborted) fail('Δεν φορτώθηκε το ημερολόγιο.');
      }
    }
    void load();
    const timer = setInterval(load, 90000);
    return () => {
      clearInterval(timer);
      ctl.abort();
    };
  }, [month, view, revision, live]);
  function move(amount: number) {
    const date = new Date(month + '-01T00:00:00Z');
    date.setUTCMonth(date.getUTCMonth() + amount);
    const target = date.toISOString().slice(0, 7);
    if (target.startsWith('20')) select(target === today.slice(0, 7) ? today : target + '-01');
  }
  function inspect(slot?: Slot) {
    open(slot);
    explain('');
    include(false);
    tell('');
  }
  async function remove(job?: Pending, review?: { id: string; google: boolean }) {
    if (busy || (!review && !job && !selected)) return;
    lock(true);
    tell('');
    try {
      const input = review
        ? { action: 'resolve', kind: 'contact', ...review }
        : job
          ? { action: 'retry', kind: job.kind, id: job.target, google: true }
          : {
              action: 'remove',
              kind: selected!.kind,
              id: selected!.id,
              version: selected!.version,
              reason: reason.trim(),
              google,
            };
      const r = await fetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      });
      const result = await r.json();
      if (!r.ok) throw Error(result.error || 'Η ενέργεια δεν ολοκληρώθηκε.');
      open(undefined);
      tell(
        result.pending
          ? 'Αφαιρέθηκε από το CRM. Η Google δεν επιβεβαίωσε τη διαγραφή.'
          : review && !review.google
            ? 'Το συμβάν παρέμεινε στο Google Calendar.'
            : job || review
              ? 'Η διαγραφή από την Google επιβεβαιώθηκε.'
              : google
                ? 'Διαγράφηκε από CRM και Google Calendar.'
                : 'Διαγράφηκε μόνο από το CRM.',
      );
      reload((n) => n + 1);
    } catch (e) {
      tell(e instanceof Error ? e.message : 'Αποτυχία διαγραφής.');
    } finally {
      lock(false);
    }
  }
  const current = data?.month === month ? data : undefined;
  const slots = (current?.slots ?? []).filter((s) => !filter || s.type === filter);
  const daily = slots.filter((s) => calendarDay(s, day));
  const place = selected?.location;
  const maps =
    place &&
    (/^https:\/\/(?:maps\.app\.goo\.gl\/|maps\.google\.com\/|(?:www\.)?google\.com\/maps\/)/i.test(place)
      ? place
      : 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(place));
  return (
    <>
      <div className="agenda-tabs" role="group" aria-label="Προβολή ημερολογίου">
        {['Μήνας', 'Διαχείριση', 'Οικονομικά'].map((v) => (
          <button type="button" aria-pressed={view === v} onClick={() => change(v)} key={v}>
            {v}
          </button>
        ))}
      </div>
      {view === 'Διαχείριση' ? (
        work
      ) : view === 'Οικονομικά' ? (
        finance
      ) : (
        <section className="agenda-month" aria-label="Μηνιαίο ημερολόγιο">
          <div className="agenda-tools">
            <h2 aria-live="polite">{monthFmt.format(new Date(month + '-01'))}</h2>
            <div>
              <button type="button" aria-label="Προηγούμενος μήνας" onClick={() => move(-1)}>
                <CitySymbol name="chevron-left" />
              </button>
              <button type="button" onClick={() => select(athensDay(new Date()))}>
                Σήμερα
              </button>
              <button type="button" aria-label="Επόμενος μήνας" onClick={() => move(1)}>
                <CitySymbol name="chevron-right" />
              </button>
            </div>
            <small>Ώρα Αθήνας</small>
          </div>
          <div className="agenda-types" role="group" aria-label="Τύπος συμβάντος">
            {Object.entries({ '': 'Όλα', ...types }).map(([key, title]) => (
              <button
                type="button"
                key={key}
                data-kind={key}
                aria-pressed={filter === key}
                onClick={() => setFilter(key)}
              >
                {key && <i />}
                {title}
              </button>
            ))}
          </div>
          {message && !selected && <p role="status">{message}</p>}
          {error && (
            <p role="alert">
              {error}{' '}
              <button type="button" onClick={() => reload((v) => v + 1)}>
                Επανάληψη
              </button>
            </p>
          )}
          {current?.offline && (
            <p role="status">Οι ώρες προέρχονται από το CRM. Δεν επιβεβαιώθηκε η ενημέρωση από την Google.</p>
          )}
          {current?.reviews[0] && (
            <RetiredContact
              key={current.reviews[0].id}
              item={current.reviews[0]}
              busy={busy}
              submit={(value) => void remove(undefined, { id: current.reviews[0].id, google: value })}
            />
          )}
          {current?.pending.map((job) => (
            <p key={job.kind + job.target}>
              Εκκρεμεί διαγραφή Google ·{' '}
              {cityTimestamp(job.removed_at, true)}
              <button className="button button-outline" disabled={busy} onClick={() => void remove(job)}>
                Επανάληψη διαγραφής
              </button>
            </p>
          ))}
          <div className="agenda-grid" aria-busy={!current && !error}>
            {labels.map((label) => (
              <strong key={label}>{label}</strong>
            ))}
            {monthGrid(month).map((date) => {
              const entries = slots.filter((slot) => calendarDay(slot, date));
              return (
                <div
                  className="agenda-cell"
                  key={date}
                  data-out={!date.startsWith(month)}
                  data-today={date === today}
                  data-picked={date === day}
                >
                  <button
                    type="button"
                    className="agenda-date"
                    onClick={() => select(date)}
                    aria-pressed={date === day}
                    aria-label={dayLabel(date) + ' · ' + entries.length + ' συμβάντα'}
                  >
                    <span>{Number(date.slice(8))}</span>
                    <span className="agenda-dots">
                      {entries.slice(0, 4).map((s) => (
                        <i key={identity(s)} data-kind={s.type} />
                      ))}
                    </span>
                  </button>
                  {entries.slice(0, 3).map((s) => (
                    <button
                      type="button"
                      className="agenda-pill"
                      key={identity(s)}
                      data-kind={s.type}
                      title={timeOf(s) + ' · ' + s.title}
                      onClick={() => {
                        select(date);
                        inspect(s);
                      }}
                    >
                      {s.time && <b>{s.time} </b>}
                      {s.title}
                    </button>
                  ))}
                  {entries.length > 3 && (
                    <button
                      type="button"
                      className="agenda-more"
                      onClick={() => {
                        select(date);
                        document.getElementById('agenda-day')?.scrollIntoView({ block: 'center' });
                      }}
                    >
                      +{entries.length - 3} ακόμη
                    </button>
                  )}
                </div>
              );
            })}
          </div>
          <div id="agenda-day">
            <h3>{dayLabel(day)}</h3>
            {!current ? (
              !error && <p role="status">Φόρτωση…</p>
            ) : !daily.length ? (
              <p>Δεν υπάρχουν συμβάντα για αυτή την ημέρα.</p>
            ) : (
              daily.map((s) => (
                <button
                  type="button"
                  className="agenda-entry"
                  key={identity(s)}
                  onClick={() => inspect(s)}
                  data-kind={s.type}
                >
                  <i />
                  <span>
                    <b>{timeOf(s)}</b>
                    <small>{types[s.type]}</small>
                  </span>
                  <strong>{s.title}</strong>
                  <CitySymbol name="chevron-right" size={18} />
                </button>
              ))
            )}
          </div>
        </section>
      )}
      {selected && (
        <CityEditor title={selected.title} busy={busy} dismiss={() => inspect()} error={message}>
          <div className="agenda-info">
            <strong>
              {dayLabel(selected.day)} · {timeOf(selected)}
            </strong>
            {selected.through !== selected.day && (
              <span>Έως {dayLabel(selected.through)}</span>
            )}
            {selected.stage && <small>{selected.stage}</small>}
            {selected.meet && (
              <a href={selected.meet} target="_blank" rel="noopener noreferrer">
                Μπες στο Meet ↗
              </a>
            )}
            {maps && (
              <a href={maps} target="_blank" rel="noopener noreferrer">
                {place} ↗
              </a>
            )}
            {selected.calendar && (
              <a href={selected.calendar} target="_blank" rel="noopener noreferrer">
                Άνοιγμα στο Google Calendar ↗
              </a>
            )}
            {selected.kind === 'renewal' && selected.clientId && (
              <a href={'/clients/' + selected.clientId + '?view=renewals'}>Άνοιγμα στις ανανεώσεις του πελάτη ↗</a>
            )}
            {current?.editable && selected.kind !== 'renewal' && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void remove();
                }}
              >
                <h3>Διαγραφή από το CRM</h3>
                {selected.kind === 'to-do' && <small>Θα διαγραφεί και η εργασία από τα To Do.</small>}
                {selected.kind === 'contact' && (
                  <small>
                    Αν η επικοινωνία ήταν σε αναμονή, το lead θα επιστρέψει στα ΝΕΟ με τις σημειώσεις του.
                  </small>
                )}
                <label>
                  Αιτιολογία
                  <input
                    maxLength={500}
                    required
                    value={reason}
                    onChange={(e) => explain(e.target.value)}
                    disabled={busy}
                  />
                </label>
                {selected.linked && (
                  <label className="agenda-check">
                    <input
                      type="checkbox"
                      checked={google}
                      disabled={busy}
                      onChange={(e) => include(e.target.checked)}
                    />
                    Διαγραφή και από το Google Calendar
                  </label>
                )}
                <button type="submit" className="button button-red" disabled={busy || !reason.trim()}>
                  {busy ? 'Διαγραφή…' : google ? 'Διαγραφή από CRM και Google' : 'Διαγραφή μόνο από το CRM'}
                </button>
              </form>
            )}
          </div>
        </CityEditor>
      )}
    </>
  );
}

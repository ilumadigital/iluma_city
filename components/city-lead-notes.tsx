'use client';
import { useRef, useState, type FormEvent } from 'react';
import { commands, noteAction, nextCall, type Command } from '@/lib/city-note-actions';
import { athensDay } from '@/lib/city-live-fields';
import { CityEditor } from './city-editor';

export type LeadHistory = {
  callback?: string | null;
  timer_started_at: string | null;
  notes: { text: string; at: string; author: string | null }[];
  contact: { on: string; service: string; url: string | null; activated: boolean } | null;
};
type RecordLead = LeadHistory & {
  id: string;
  company_name: string;
  has_meeting?: boolean;
  status: string;
  version: number;
  website_details?: Record<string, unknown> | null;
};
const displayDay = (day: string) => day.split('-').reverse().join('/');
function shiftDay(day: string, by: number) {
  const value = new Date(day + 'T00:00:00Z');
  value.setUTCDate(value.getUTCDate() + by);
  return value.toISOString().slice(0, 10);
}

export function LeadNotes({ lead, edit }: { lead: RecordLead; edit: () => void }) {
  const { notes, contact } = lead;
  return (
    <>
      {contact && (
        <div className="lead-contact">
          <strong>
            Επικοινωνία · {displayDay(contact.on)} · {contact.service}
          </strong>
          {contact.url ? (
            <a href={contact.url} target="_blank" rel="noopener noreferrer">
              Google Calendar ↗
            </a>
          ) : (
            <span>Εκκρεμεί συγχρονισμός με Google Calendar</span>
          )}
        </div>
      )}
      <button
        type="button"
        className="lead-notes"
        onClick={edit}
        aria-label={'Σημειώσεις · ' + lead.company_name}
      >
        <strong>Σημειώσεις{notes.length ? ' (' + notes.length + ')' : ''}</strong>
        {notes.length > 0 && <span>{notes[0].text}</span>}
        <b>＋ Προσθήκη</b>
      </button>
    </>
  );
}

export function LeadNoteEditor({
  lead,
  schedule,
  offset,
  close,
  complete,
}: {
  lead: RecordLead;
  schedule: boolean;
  offset: number;
  close: () => void;
  complete: (message: string, command?: Command) => void;
}) {
  const [service, setService] = useState(
    lead.contact?.service ||
      (typeof lead.website_details?.service === 'string' ? lead.website_details.service : ''),
  );
  const [on, setDay] = useState(lead.status === 'booked' ? lead.contact?.on || '' : '');
  const [note, setNote] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const key = useRef('');
  const today = athensDay(new Date(Date.now() + offset));
  const tomorrow = shiftDay(today, 1);
  const [when, choose] = useState(() => nextCall(today));
  const [google, include] = useState(false);
  const { command, emailed } = noteAction(note);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      key.current ||= crypto.randomUUID();
      const response = await fetch('/api/city/leads/' + lead.id + '/follow-up', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key.current },
        body: JSON.stringify(
          schedule
            ? { action: 'schedule', service, on, note, version: lead.version, expected_status: lead.status }
            : {
                action: 'note',
                note,
                version: lead.version,
                when: command === 'na' ? when : undefined,
                google: command === 'bl' && google,
              },
        ),
      });
      const result = await response.json();
      if (!response.ok)
        throw Error(
          response.status === 403
            ? 'Δεν έχεις δικαίωμα αποθήκευσης.'
            : result.error || 'Η αποθήκευση απέτυχε.',
        );
      if (!schedule) {
        if (command === 'na')
          return complete(
            'Η επανάκληση καταχωρίστηκε.' +
              (result.connected ? '' : ' Εκκρεμεί η σύνδεση του Google Calendar.'),
            command,
          );
        if (command === 'bl')
          return complete(
            'Το lead αποκλείστηκε και διαγράφηκε.' +
              (result.pending ? ' Εκκρεμεί διαγραφή Google στο Calendar.' : ''),
          );
        if (command === 'ni') return complete('Το lead μεταφέρθηκε στα Άκυρα.');
        return complete('Η σημείωση προστέθηκε.');
      }
      complete(
        'Επικοινωνία με ' +
          lead.company_name +
          ' στις ' +
          displayDay(on) +
          '. ' +
          (on === tomorrow
            ? 'Το lead επέστρεψε ήδη στα ΝΕΟ. '
            : 'Επιστροφή στα ΝΕΟ στις ' + displayDay(shiftDay(on, -1)) + '. ') +
          (result.connected ? '' : 'Εκκρεμεί η σύνδεση του sales@iluma.gr στις Διασυνδέσεις.'),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Η αποθήκευση απέτυχε.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <CityEditor
      title={(schedule ? 'Μελλοντική επικοινωνία' : 'Σημειώσεις') + ' · ' + lead.company_name}
      busy={busy}
      error={error}
      dismiss={close}
    >
      <form
        onSubmit={submit}
        onChange={() => {
          key.current = '';
        }}
      >
        {schedule && (
          <>
            <label>
              Ημερομηνία επικοινωνίας *
              <input
                type="date"
                min={tomorrow}
                required
                value={on}
                onChange={(e) => setDay(e.target.value)}
              />
            </label>
            <label>
              Υπηρεσία *
              <input
                required
                maxLength={120}
                value={service}
                onChange={(e) => setService(e.target.value)}
                placeholder="π.χ. Κατασκευή e-shop"
              />
            </label>
            <div className="lead-contact">
              <strong>
                ΕΠΙΚΟΙΝΩΝΙΑ - {lead.company_name} - {service.trim() || 'Υπηρεσία'}
              </strong>
              <span>{on && displayDay(on) + ' · '}Ολοήμερο συμβάν στο Google Calendar · sales@iluma.gr</span>
              {on >= tomorrow && (
                <span>
                  {on === tomorrow ? 'Άμεση επιστροφή' : 'Επιστροφή στις ' + displayDay(shiftDay(on, -1))} ως
                  ΝΕΟ με νέο 24ωρο.
                </span>
              )}
            </div>
          </>
        )}
        <label>
          Νέα σημείωση{!schedule && ' *'}
          <textarea
            rows={4}
            maxLength={3000}
            required={!schedule}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Πρώτο audit, ανάγκες, επόμενα βήματα…"
          />
        </label>
        {!schedule && (
          <div className="out-instructions">
            <small>Εντολή στο τέλος της σημείωσης</small>
            <div className="out-tokens">
              {(Object.keys(commands) as Command[]).map((c) => (
                <button
                  type="button"
                  key={c}
                  aria-pressed={command === c}
                  disabled={busy}
                  data-danger={c === 'bl'}
                  onClick={() => {
                    key.current = '';
                    include(false);
                    setNote((noteAction(note).detail + (c === command ? '' : ' --- ' + c)).trim());
                  }}
                >
                  <b>--- {c}</b> {commands[c]}
                </button>
              ))}
            </div>
            {command === 'na' && (
              <label>
                Επανάκληση · ώρα Αθήνας
                <input type="datetime-local" value={when} onChange={(e) => choose(e.target.value)} required />
                <small>15 λεπτά στο Calendar και ειδοποίηση την ώρα της κλήσης.</small>
              </label>
            )}
            {command === 'bl' && (
              <>
                <p role="alert">
                  Η αποθήκευση θα διαγράψει το lead και θα αποκλείσει το email και το κινητό του από το SMS &
                  Email.
                </p>
                {(lead.has_meeting || lead.contact || lead.callback) && (
                  <label className="agenda-check">
                    <input type="checkbox" checked={google} onChange={(e) => include(e.target.checked)} />
                    Διαγραφή και από το Google Calendar
                  </label>
                )}
              </>
            )}
            {command === 'ni' && <strong>Με την αποθήκευση θα μεταφερθεί στα Άκυρα.</strong>}
            {((command && command !== 'bl' && command !== 'ni') || (!command && emailed)) && (
              <small>Κατάσταση · Contacted</small>
            )}
          </div>
        )}
        <button
          type="submit"
          className={command === 'bl' ? 'button button-red' : 'button button-green'}
          disabled={busy || (schedule ? !on || !service.trim() : !note.trim())}
        >
          {busy
            ? 'Αποθήκευση…'
            : schedule
              ? 'Προγραμματισμός επικοινωνίας'
              : command === 'bl'
                ? 'Αποκλεισμός και διαγραφή lead'
                : command === 'na'
                  ? 'Αποθήκευση και επανάκληση'
                  : 'Αποθήκευση σημείωσης'}
        </button>
      </form>
      {lead.notes.length > 0 && (
        <section className="lead-history">
          <h3>Ιστορικό σημειώσεων</h3>
          {lead.notes.map((item, i) => (
            <div key={i}>
              {item.author && <strong>{item.author} · </strong>}
              <time dateTime={item.at}>
                {new Date(item.at).toLocaleString('el-GR', {
                  timeZone: 'Europe/Athens',
                  dateStyle: 'short',
                  timeStyle: 'short',
                })}
              </time>
              <p>{item.text}</p>
            </div>
          ))}
        </section>
      )}
    </CityEditor>
  );
}

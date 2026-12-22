'use client';
import { useEffect, useState, type FormEvent } from 'react';
import { CityEditor } from './city-editor';
import { AutomaticVat, type Approval } from './city-vat-lookup';
import { leadClock } from '@/lib/city-live-fields';

export function LeadTimer({ created, offset }: { created: string; offset: number }) {
  const [now, set] = useState(() => Date.now() + offset);
  useEffect(() => {
    function tick() {
      set(Date.now() + offset);
    }
    tick();
    if (!leadClock(created, Date.now() + offset).seconds) return;
    const timer = setInterval(() => {
      tick();
      if (!leadClock(created, Date.now() + offset).seconds) clearInterval(timer);
    }, 1000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [created, offset]);
  const { seconds, time, color } = leadClock(created, now);
  return (
    <span className={'lead-time ' + color} role="timer">
      <span>{seconds ? 'Απομένουν' : 'Έληξε'}</span> {time}
    </span>
  );
}
export type LeadAction = 'Meet' | 'Ραντεβού' | 'Μετατροπή σε πελάτη';
type Lead = {
  id: string;
  company_name: string;
  version: number;
  website_details?: Record<string, unknown> | null;
};
export function LeadActionForm({
  action,
  lead,
  close,
  complete,
}: {
  action: LeadAction;
  lead: Lead;
  close: () => void;
  complete: (message: string) => void;
}) {
  const [busy, lock] = useState(false),
    [error, fail] = useState(''),
    [approval, setApproval] = useState<Approval | null>();
  const [result, show] = useState<{ url: string; meet?: string; localError?: boolean }>();
  const convert = action === 'Μετατροπή σε πελάτη';
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || (convert && !approval)) return;
    const fields = Object.fromEntries(new FormData(e.currentTarget));
    lock(true);
    fail('');
    try {
      const r = await fetch(convert ? '/api/city/clients' : '/api/city/calendar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify(
          convert
            ? { fromLead: lead.id, version: lead.version, registry: approval }
            : { lead: lead.id, kind: action === 'Meet' ? 'meet' : 'visit', ...fields },
        ),
      });
      const data = await r.json();
      if (!r.ok) throw Error(data.error || 'Δεν ολοκληρώθηκε η ενέργεια.');
      if (convert) complete('Ο πελάτης δημιουργήθηκε και συνδέθηκε με το lead.');
      else show(data);
    } catch (e) {
      fail(e instanceof Error ? e.message : 'Πρόβλημα σύνδεσης.');
    } finally {
      lock(false);
    }
  }
  return (
    <CityEditor title={action + ' · ' + lead.company_name} busy={busy} error={error} dismiss={close}>
      {result ? (
        <div>
          <p role="status">Καταχωρίστηκε στο ημερολόγιο sales@iluma.gr.</p>
          {result.localError && (
            <p role="alert">Δεν ενημερώθηκε το ημερολόγιο CITY. Το συμβάν υπάρχει στην Google.</p>
          )}
          <a className="button button-outline" target="_blank" rel="noreferrer" href={result.url}>
            Google Calendar ↗
          </a>
          {result.meet && (
            <a className="button button-green" target="_blank" rel="noreferrer" href={result.meet}>
              Google Meet ↗
            </a>
          )}
          {action === 'Meet' && !result.meet && (
            <p>Η Google ετοιμάζει τον σύνδεσμο. Άνοιξε το συμβάν στο Calendar.</p>
          )}
        </div>
      ) : (
        <form onSubmit={submit}>
          {convert ? (
            <AutomaticVat required disabled={busy} change={(value) => setApproval(value)} />
          ) : (
            <>
              <p>Google Calendar · sales@iluma.gr</p>
              <label>
                Ημερομηνία και ώρα Αθήνας
                <input name="when" type="datetime-local" required />
              </label>
              <label>
                Διάρκεια
                <select name="minutes" defaultValue="30">
                  {[15, 30, 45, 60, 90, 120].map((v) => (
                    <option key={v} value={v}>
                      {v} λεπτά
                    </option>
                  ))}
                </select>
              </label>
              {action === 'Ραντεβού' && (
                <label>
                  Τοποθεσία
                  <input name="location" maxLength={240} required />
                </label>
              )}
              <label>
                Email για αποστολή πρόσκλησης (προαιρετικό)
                <input
                  type="email"
                  name="guest"
                  placeholder={String(lead.website_details?.email || '')}
                  maxLength={254}
                />
              </label>
              {action === 'Meet' && <small>Θα δημιουργηθεί σύνδεσμος Google Meet.</small>}
            </>
          )}
          <button className="button button-green" disabled={busy || (convert && !approval)}>
            {busy ? 'Αποθήκευση…' : convert ? action : 'Δημιουργία συμβάντος'}
          </button>
        </form>
      )}
    </CityEditor>
  );
}

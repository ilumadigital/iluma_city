'use client';
import { CityDateInput } from './city-date-input';
import { useEffect, useState, type FormEvent } from 'react';
import { CityEditor } from './city-editor';
import {
  AutomaticVat,
  ManualClientFields,
  type Approval,
  type ExistingMatch,
  type ClientMatch,
} from './city-vat-lookup';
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
  city?: string | null;
  phone?: string | null;
  client_id?: string | null;
  has_meeting?: boolean;
  contact?: { url: string | null } | null;
  website_details?: Record<string, unknown> | null;
};

function ClientFinder({
  lead,
  busy,
  link,
}: {
  lead: Lead;
  busy: boolean;
  link: (client: ClientMatch) => void;
}) {
  const [query, search] = useState(lead.company_name),
    [clients, list] = useState<ClientMatch[]>([]);
  const [message, note] = useState('');
  useEffect(() => {
    const q = query.trim();
    if (!q) {
      note('Συμπλήρωσε επωνυμία, τηλέφωνο ή email.');
      return;
    }
    const abort = new AbortController();
    note('Αναζήτηση…');
    const timer = setTimeout(async () => {
      try {
        const r = await fetch('/api/city/clients?' + new URLSearchParams({ view: 'link', q }), {
          signal: abort.signal,
          cache: 'no-store',
        });
        if (!r.ok) throw Error();
        const data = await r.json();
        if (abort.signal.aborted) return;
        list(data.clients);
        note(data.clients.length ? '' : 'Δεν βρέθηκε καρτέλα. Δοκίμασε άλλη αναζήτηση.');
      } catch {
        if (!abort.signal.aborted) note('Η αναζήτηση δεν ολοκληρώθηκε.');
      }
    }, 250);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [query]);
  return (
    <div className="auto-vat">
      <label>
        Επωνυμία, τηλέφωνο ή email
        <input
          type="search"
          maxLength={200}
          disabled={busy}
          value={query}
          onChange={(e) => {
            list([]);
            search(e.target.value);
          }}
        />
      </label>
      <small role="status">{message}</small>
      {clients.map((c) => (
        <div key={c.id} className="vat-notice">
          <a href={'/clients/' + c.id} target="_blank" rel="noopener noreferrer">
            {c.name} ↗
          </a>
          <small>{[c.trade_name, c.city, c.phone, c.email].filter(Boolean).join(' · ')}</small>
          <button type="button" className="button button-outline" disabled={busy} onClick={() => link(c)}>
            Σύνδεση με πελάτη
          </button>
        </div>
      ))}
    </div>
  );
}

export function DeleteLead({
  lead,
  close,
  complete,
}: {
  lead: Lead;
  close: () => void;
  complete: (message: string) => void;
}) {
  const [busy, lock] = useState(false),
    [error, fail] = useState('');
  const [key] = useState(() => crypto.randomUUID());
  const [google, setGoogle] = useState(false);
  async function remove() {
    if (busy) return;
    lock(true);
    fail('');
    try {
      const r = await fetch('/api/city/leads/' + lead.id, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
        body: JSON.stringify({ version: lead.version, google }),
      });
      if (!r.ok)
        throw Error(
          r.status === 403
            ? 'Δεν έχεις δικαίωμα διαγραφής.'
            : [404, 409].includes(r.status)
              ? 'Το lead άλλαξε ή διαγράφηκε. Κλείσε το παράθυρο και έλεγξε τη λίστα.'
              : 'Η διαγραφή απέτυχε.',
        );
      const response = await r.json();
      complete(
        'Το lead «' +
          lead.company_name +
          '» διαγράφηκε.' +
          (response.pending ? ' Εκκρεμεί διαγραφή Google. Άνοιξε το Calendar για επανάληψη.' : ''),
      );
    } catch (e) {
      fail(e instanceof Error ? e.message : 'Η διαγραφή απέτυχε.');
    } finally {
      lock(false);
    }
  }
  return (
    <CityEditor title="Διαγραφή lead" busy={busy} error={error} dismiss={close}>
      <p>
        Να διαγραφεί το lead <strong>«{lead.company_name}»</strong> από τη λίστα;
      </p>
      {lead.client_id && <p>Η συνδεδεμένη καρτέλα πελάτη θα διατηρηθεί.</p>}
      {(lead.has_meeting || lead.contact) && (
        <>
          <p>Οι συναντήσεις και οι επικοινωνίες του lead θα αφαιρεθούν από το CRM.</p>
          <label className="agenda-check">
            <input
              type="checkbox"
              checked={google}
              disabled={busy}
              onChange={(e) => setGoogle(e.target.checked)}
            />
            Διαγραφή των συνδεδεμένων συμβάντων και από το Google Calendar
          </label>
        </>
      )}
      <div className="city-client-actions">
        <button type="button" className="button button-outline" disabled={busy} onClick={close}>
          Ακύρωση
        </button>
        <button type="button" className="button button-red" disabled={busy} onClick={remove}>
          {busy ? 'Διαγραφή…' : 'Διαγραφή lead'}
        </button>
      </div>
    </CityEditor>
  );
}

export function LeadActionForm({
  action,
  initialVat,
  lead,
  close,
  complete,
}: {
  action: LeadAction;
  initialVat?: string;
  lead: Lead;
  close: () => void;
  complete: (message: string) => void;
}) {
  if (action !== 'Μετατροπή σε πελάτη')
    return (
      <BookingForm
        action={action}
        target={{ lead: lead.id }}
        name={lead.company_name}
        email={String(lead.website_details?.email || '')}
        close={close}
      />
    );
  return <ConvertLead lead={lead} initialVat={initialVat} close={close} complete={complete} />;
}

function ConvertLead({
  lead,
  initialVat,
  close,
  complete,
}: {
  lead: Lead;
  initialVat?: string;
  close: () => void;
  complete: (message: string) => void;
}) {
  const [busy, lock] = useState(false),
    [error, fail] = useState(''),
    [approval, setApproval] = useState<Approval | null>();
  const [searching, search] = useState(false),
    [match, setMatch] = useState<ExistingMatch | null>(null);
  async function link(client: ClientMatch, identity?: ExistingMatch['identity']) {
    if (busy) return;
    lock(true);
    fail('');
    try {
      const r = await fetch('/api/city/clients/' + client.id + '/leads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({ lead_id: lead.id, version: lead.version, identity }),
      });
      if (!r.ok)
        throw Error(r.status === 409 ? (await r.json()).error : 'Δεν ολοκληρώθηκε η σύνδεση με την καρτέλα.');
      complete('Το lead συνδέθηκε με την καρτέλα «' + client.name + '».');
    } catch (e) {
      fail(e instanceof Error ? e.message : 'Η σύνδεση απέτυχε.');
    } finally {
      lock(false);
    }
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (searching) return;
    if (match) return link(match.client, match.identity);
    if (busy || !approval) return;
    const fields = Object.fromEntries(new FormData(e.currentTarget));
    const { billing_address, ...manual } = fields;
    const conversion =
      approval?.source === 'manual'
        ? { registry: { ...approval, address: billing_address }, manual }
        : { registry: approval };
    lock(true);
    fail('');
    try {
      const r = await fetch('/api/city/clients', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({ fromLead: lead.id, version: lead.version, ...conversion }),
      });
      const data = await r.json();
      if (!r.ok) throw Error(data.error || 'Δεν ολοκληρώθηκε η ενέργεια.');
      complete('Ο πελάτης δημιουργήθηκε και συνδέθηκε με το lead.');
    } catch (e) {
      fail(e instanceof Error ? e.message : 'Πρόβλημα σύνδεσης.');
    } finally {
      lock(false);
    }
  }
  return (
    <CityEditor
      title={'Μετατροπή σε πελάτη · ' + lead.company_name}
      busy={busy}
      error={error}
      dismiss={close}
    >
      <div className="lead-stages conversion-mode" role="group" aria-label="Τρόπος σύνδεσης">
        <button
          type="button"
          disabled={busy}
          aria-pressed={!searching}
          onClick={() => {
            fail('');
            search(false);
          }}
        >
          Με ΑΦΜ
        </button>
        <button
          type="button"
          disabled={busy}
          aria-pressed={searching}
          onClick={() => {
            fail('');
            search(true);
          }}
        >
          Υπάρχων πελάτης
        </button>
      </div>
      {searching && <ClientFinder lead={lead} busy={busy} link={link} />}
      <div hidden={searching}>
        <form onSubmit={submit}>
          <AutomaticVat
            initialVat={initialVat}
            required
            disabled={busy}
            onExisting={setMatch}
            change={(value) => {
              setApproval(value);
              fail('');
            }}
          />
          {approval?.source === 'manual' && <ManualClientFields lead={lead} />}
          <button className="button button-green" disabled={busy || (!approval && !match)}>
            {busy ? 'Αποθήκευση…' : match ? 'Σύνδεση με πελάτη' : 'Μετατροπή σε πελάτη'}
          </button>
        </form>
      </div>
    </CityEditor>
  );
}

export function BookingForm({
  action,
  target,
  name,
  email,
  close,
  saved,
}: {
  action: 'Meet' | 'Ραντεβού';
  target: { lead: string } | { client: string };
  name: string;
  email?: string | null;
  close: () => void;
  saved?: () => void;
}) {
  const [busy, lock] = useState(false);
  const [error, fail] = useState('');
  const [guest, setGuest] = useState('');
  const [result, show] = useState<{ url: string; meet?: string; localError?: boolean }>();
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const fields = Object.fromEntries(new FormData(e.currentTarget));
    lock(true);
    fail('');
    try {
      const r = await fetch('/api/city/calendar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({ ...target, kind: action === 'Meet' ? 'meet' : 'visit', ...fields }),
      });
      const data = await r.json();
      if (!r.ok) throw Error(data.error || 'Δεν ολοκληρώθηκε η κράτηση.');
      show(data);
      saved?.();
      window.dispatchEvent(new Event('city-refresh'));
    } catch (e) {
      fail(e instanceof Error ? e.message : 'Πρόβλημα σύνδεσης.');
    } finally {
      lock(false);
    }
  }
  return (
    <CityEditor title={action + ' · ' + name} busy={busy} error={error} dismiss={close}>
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
          <fieldset className="booking-fields" disabled={busy}>
            <p>Google Calendar · sales@iluma.gr</p>
            <label>
              Ημερομηνία και ώρα Αθήνας
              <CityDateInput name="when" withTime required />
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
                placeholder={email || 'Χωρίς πρόσκληση'}
                value={guest}
                onChange={(e) => setGuest(e.target.value)}
                maxLength={254}
              />
            </label>
            {email && guest !== email && (
              <button type="button" className="button button-outline" onClick={() => setGuest(email)}>
                Χρήση {email}
              </button>
            )}
            {action === 'Meet' && <small>Θα δημιουργηθεί σύνδεσμος Google Meet.</small>}

            <button className="button button-green" disabled={busy}>
              {busy ? 'Αποθήκευση…' : guest ? 'Δημιουργία και αποστολή πρόσκλησης' : 'Δημιουργία συμβάντος'}
            </button>
          </fieldset>
        </form>
      )}
    </CityEditor>
  );
}

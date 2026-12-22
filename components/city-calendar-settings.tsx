'use client';
import { useEffect, useState, type FormEvent } from 'react';
import { useLiveVersion } from './city-live';

export function CalendarSettings() {
  const [info, set] = useState<{ connected: boolean; redirect: string }>();
  const [note, status] = useState(''),
    [busy, lock] = useState(false);
  const rev = useLiveVersion('settings');
  useEffect(() => {
    if (new URLSearchParams(location.search).get('calendar') === 'error')
      status('Η σύνδεση απέτυχε. Επίλεξε το sales@iluma.gr και δώσε πρόσβαση στο Calendar.');
    const a = new AbortController();
    fetch('/api/city/calendar', { cache: 'no-store', signal: a.signal })
      .then(async (r) => {
        if (!r.ok) throw Error();
        set(await r.json());
      })
      .catch(() => {
        if (!a.signal.aborted) status('Η σύνδεση ημερολογίου απαιτεί διαχειριστή.');
      });
    return () => a.abort();
  }, [rev]);
  async function connect(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    lock(true);
    try {
      const r = await fetch('/api/city/calendar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'authorize', ...Object.fromEntries(new FormData(e.currentTarget)) }),
      });
      const data = await r.json();
      if (!r.ok) throw Error(data.error || 'Έλεγξε τα στοιχεία OAuth.');
      location.assign(data.url);
    } catch (e) {
      status(e instanceof Error ? e.message : 'Αποτυχία σύνδεσης.');
      lock(false);
    }
  }
  return (
    <section className="city-device">
      <h3>Google Calendar και Meet</h3>
      {info && (
        <>
          <p>sales@iluma.gr · {info.connected ? 'Συνδεδεμένο' : 'Απαιτείται σύνδεση'}</p>
          <details open={!info.connected}>
            <summary>Ρύθμιση Google OAuth</summary>
            <p>
              Ενεργοποίησε το Google Calendar API. Στην εφαρμογή ιστού OAuth δήλωσε ως διεύθυνση επιστροφής το{' '}
              <code>{info.redirect}</code>.
            </p>
            <form onSubmit={connect}>
              <label>
                Client ID
                <input name="client_id" required autoComplete="off" />
              </label>
              <label>
                Client secret
                <input name="client_secret" type="password" autoComplete="new-password" required />
              </label>
              <button className="button button-green" disabled={busy}>
                Σύνδεση με Google
              </button>
            </form>
          </details>
        </>
      )}
      <p role="status">{note}</p>
    </section>
  );
}

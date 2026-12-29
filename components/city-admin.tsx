'use client';
import { cityTimestamp } from '@/lib/city-dates';
import { useEffect, useState } from 'react';
import {useLiveVersion} from './city-live';
import {TeamPanel} from './city-team';
import { authClient } from '@/lib/auth-client';
type Status = {
  role: string;
  profiles: { display_name: string; call_target: number }[];
  connections: Record<string, boolean>;
};
const path = '/api/city/settings/overview';
export function CityAdmin({ mode }: { mode: string }) {
  const [status, set] = useState<Status>(),
    [notice, message] = useState('');
  const version=useLiveVersion('work team settings');
  useEffect(() => {
    const a = new AbortController();
    void fetch(path, { signal: a.signal, cache: 'no-store' })
      .then(async (r) => {
        if (!r.ok) throw Error();
        const v = await r.json();
        if (!a.signal.aborted) set(v);
      })
      .catch(() => {
        if (!a.signal.aborted) message('Απαιτείται πρόσβαση διαχειριστή και ενεργό CRM.');
      });
    return () => a.abort();
  }, [version]);
  if (!status) return <p role="status">{notice || 'Ανάκτηση…'}</p>;
  if (mode === 'data')
    return (
      <>
        <h3>Εξαγωγή επαφών</h3>
        <p>
          Πελάτες και leads σε JSON με στοιχεία επικοινωνίας. Φύλαξε το αρχείο σε ιδιωτικό χώρο. Η πλήρης
          επαναφορά βάσης παραμένει λειτουργία του server.
        </p>
        <a className="button button-outline" href={path + '?export=crm'} download>
          Λήψη επαφών
        </a>{' '}
        <a className="button button-outline" href="/leads">
          Εισαγωγή CSV
        </a>
      </>
    );
  if(mode==='team')return <TeamPanel/>;
  return (
    <>
      <h3>Ρύθμιση διασυνδέσεων</h3>
      <p>Ενδείξεις παραμετροποίησης server. Δεν έχει πραγματοποιηθεί κλήση σε εξωτερικό πάροχο.</p>
      {Object.entries(status.connections).map(([label, enabled]) => (
        <p key={label}>
          {label} · <strong>{enabled ? 'Ρυθμισμένο' : 'Ανενεργό ή ελλιπές'}</strong>
        </p>
      ))}
    </>
  );
}
export function CitySessions() {
  const { data: session } = authClient.useSession();
  const [rows, set] = useState<{ id: string; expiresAt: Date; userAgent?: string | null }[]>([]);
  const [notice, message] = useState(''),
    [busy, lock] = useState(false);
  const [revision, tick] = useState(0);
  useEffect(() => {
    let active = true;
    void authClient
      .listSessions()
      .then((r) => {
        if (!active) return;
        if (r.error) throw Error();
        set(r.data.map(({ id, expiresAt, userAgent }) => ({ id, expiresAt, userAgent })));
      })
      .catch(() => {
        if (active) message('Δεν ανακτήθηκαν οι συνεδρίες.');
      });
    return () => {
      active = false;
    };
  }, [revision]);
  async function revoke() {
    if (!confirm('Αποσύνδεση όλων των άλλων συσκευών;')) return;
    lock(true);
    try {
      const r = await authClient.revokeOtherSessions();
      if (r.error) throw Error();
      message('Οι άλλες συνεδρίες τερματίστηκαν.');
      tick((n) => n + 1);
    } catch {
      message('Η αποσύνδεση δεν επιβεβαιώθηκε.');
    } finally {
      lock(false);
    }
  }
  return (
    <>
      <h4>Ενεργές συνεδρίες</h4>
      {rows.map((s) => (
        <p key={s.id} style={{ overflowWrap: 'anywhere' }}>
          {session?.session.id === s.id ? 'Αυτή η συσκευή' : s.userAgent || 'Άλλη συσκευή'} · Λήξη{' '}
          {cityTimestamp(s.expiresAt, true)}
        </p>
      ))}
      <button className="button button-outline" disabled={busy || rows.length < 2} onClick={revoke}>
        Αποσύνδεση άλλων συσκευών
      </button>
      <p role="status">{notice}</p>
    </>
  );
}

'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
type Doc = {
  mark: string;
  issue_date: string;
  invoice_type: string;
  gross: string;
  counterpart_name: string | null;
  cancelled_by_mark: string | null;
  clientId?: string;
  clientName?: string;
  ambiguous: boolean;
};
type State = {
  available: boolean;
  worker: boolean;
  plan: {
    version: number;
    enabled: boolean;
    outcome: string | null;
    next_run: string;
    running: boolean;
  } | null;
  snapshot: { captured_at: string; starts_on: string; ends_on: string; documents: Doc[] } | null;
};
const date = (v: string) => new Date(v).toLocaleString('el-GR', { timeZone: 'Europe/Athens' });
const states: Record<string, string> = {
  complete: 'Πλήρης ανάγνωση',
  failed: 'Αποτυχία ανάγνωσης',
  partial: 'Ελλιπής ανάγνωση',
  configuration: 'Έλεγξε τα στοιχεία σύνδεσης',
};
export function MydataSync() {
  const [data, set] = useState<State>(),
    [error, fail] = useState(''),
    [busy, lock] = useState(false),
    [review, filter] = useState(false),
    [limit, more] = useState(25);
  async function load(enabled?: boolean) {
    lock(true);
    fail('');
    try {
      const r = await fetch('/api/city/mydata/sync', {
        cache: 'no-store',
        ...(enabled === undefined
          ? {}
          : {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ enabled, version: data?.plan?.version || 0 }),
            }),
      });
      if (r.status === 403) {
        set(undefined);
        return;
      }
      const value = await r.json();
      if (!r.ok) throw Error(value.error);
      set(value);
    } catch (e) {
      fail(e instanceof Error ? e.message : 'Αποτυχία φόρτωσης.');
    } finally {
      lock(false);
    }
  }
  useEffect(() => {
    void load();
  }, []);
  const plan = data?.plan,
    snap = data?.snapshot;
  const rows = [...(snap?.documents || [])].reverse().filter((d) => !review || !d.clientId);
  if (!data && !error) return null;
  return (
    <details className="city-sync-panel">
      <summary>
        Αυτόματη ανάγνωση myDATA · {plan?.enabled ? 'Ενεργή' : 'Ανενεργή'}{' '}
        {snap ? ' · ' + date(snap.captured_at) : ''}
      </summary>
      <p>
        Παραστατικά του εκδότη για τις τελευταίες 31 ημέρες. Ανανέωση ανά έξι ώρες με τον οικονομικό worker. Η
        παύση των αυτοματισμών διακόπτει και την ανάγνωση. Δεν δημιουργούνται εισπράξεις ή κινήσεις στην ΑΑΔΕ.
      </p>
      {error && <p role="alert">{error}</p>}
      {data && (!data.available || !data.worker) && (
        <p>Χρειάζεται ρύθμιση του worker και της ανάγνωσης myDATA στον server.</p>
      )}
      {plan && (
        <p>
          {plan.running ? 'Ανάκτηση σε εξέλιξη' : states[plan.outcome || ''] || 'Αναμονή πρώτης εκτέλεσης'}{' '}
          {plan.enabled && !plan.running && ' · Επόμενη εκτέλεση από ' + date(plan.next_run)}
        </p>
      )}
      <div className="city-client-actions">
        <button className="button button-outline" disabled={busy} onClick={() => load()}>
          Ανανέωση κατάστασης
        </button>
        {data && (
          <button
            className="button button-outline"
            disabled={busy || (!plan?.enabled && (!data.available || !data.worker))}
            onClick={() => {
              if (
                confirm(
                  plan?.enabled
                    ? 'Παύση αυτόματης ανάγνωσης;'
                    : 'Ενεργοποίηση τακτικής ανάγνωσης και αποθήκευσης των παραστατικών στο CITY;',
                )
              )
                void load(!plan?.enabled);
            }}
          >
            {plan?.enabled ? 'Παύση' : 'Ενεργοποίηση'}
          </button>
        )}
      </div>
      {snap && (
        <>
          <h3>Τελευταία πλήρης ανάγνωση</h3>
          <p>
            {snap.starts_on} – {snap.ends_on} · {snap.documents.length} παραστατικά
          </p>
          <label>
            <input
              type="checkbox"
              checked={review}
              onChange={(e) => {
                filter(e.target.checked);
                more(25);
              }}
            />{' '}
            Μόνο χωρίς μοναδική αντιστοίχιση
          </label>
          {!rows.length && <p>Δεν υπάρχουν εγγραφές στην επιλογή.</p>}
          {rows.slice(0, limit).map((d) => (
            <div key={d.mark} className="city-sync-row">
              <strong>
                {d.clientId ? (
                  <Link href={'/clients/' + d.clientId}>{d.clientName}</Link>
                ) : (
                  d.counterpart_name || 'Χωρίς επωνυμία'
                )}
              </strong>
              <span>
                {d.issue_date} · {d.invoice_type} · MARK {d.mark}
              </span>
              <span>
                {d.cancelled_by_mark ? 'Ακυρωμένο' : d.gross}{' '}
                {d.ambiguous ? ' · Διπλό ΑΦΜ' : !d.clientId ? ' · Χωρίς σύνδεση' : ''}
              </span>
            </div>
          ))}
          {rows.length > limit && (
            <button className="button button-outline" onClick={() => more(limit + 25)}>
              Περισσότερα
            </button>
          )}
        </>
      )}
    </details>
  );
}

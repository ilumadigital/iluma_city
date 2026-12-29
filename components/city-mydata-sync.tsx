'use client';
import { cityDate, cityTimestamp } from '@/lib/city-dates';
import {useLiveVersion} from './city-live';
import { useEffect, useState } from 'react';
import {recentTransmission,athensDay} from '@/lib/city-live-fields';
import Link from 'next/link';
type Doc = {
  source:string;mark: string;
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
    issue_source: 'transmitted' | 'received' | null;
    last_issue: string | null;
    attempt_at: string | null;
    next_run: string;
    running: boolean;
  } | null;
  snapshot: { captured_at: string; starts_on: string; ends_on: string; documents: Doc[] } | null;
};
const date = (v: string) => cityTimestamp(v, true);
const states: Record<string, string> = {
  complete: 'Πλήρης ανάγνωση',
  failed: 'Αποτυχία ανάγνωσης',
  partial: 'Ελλιπής ανάγνωση',
  configuration: 'Έλεγξε τα στοιχεία σύνδεσης',
};
const issues: Record<string, string> = {
  cursor_repeat: 'Η ΑΑΔΕ επέστρεψε ξανά τον ίδιο δείκτη σελίδας.',
  page_limit: 'Οι σελίδες αποθηκεύτηκαν. Η λήψη θα συνεχιστεί στον επόμενο έλεγχο.',
  deadline: 'Η ανάγνωση ξεπέρασε το χρονικό όριο.',
  page_error: 'Η ανάκτηση επόμενης σελίδας διακόπηκε.',
  unreadable: 'Λείπουν ή δεν αναγνωρίζονται πεδία σε ένα ή περισσότερα παραστατικά.',
  conflict: 'Βρέθηκαν διαφορετικά στοιχεία για το ίδιο ΜΑΡΚ. Χρειάζεται έλεγχος.',
  document_limit: 'Βρέθηκαν περισσότερα από 5.000 παραστατικά του εκδότη.',
  credentials: 'Έλεγξε τα αποθηκευμένα στοιχεία myDATA και το ΑΦΜ εκδότη.',
  credentials_changed: 'Τα στοιχεία σύνδεσης άλλαξαν κατά την ανάγνωση.',
  access: 'Η ΑΑΔΕ απέρριψε την πρόσβαση. Έλεγξε τα στοιχεία σύνδεσης.',
  rate_limit: 'Η ΑΑΔΕ περιόρισε προσωρινά τα αιτήματα.',
  upstream: 'Η υπηρεσία της ΑΑΔΕ είναι προσωρινά μη διαθέσιμη.',
  network: 'Το CITY δεν μπόρεσε να συνδεθεί με την ΑΑΔΕ.',
  response: 'Η απάντηση της ΑΑΔΕ δεν ήταν η αναμενόμενη.',
  read_error: 'Η ανάκτηση δεδομένων διακόπηκε.',
};
export function MydataSync({onInspect}: {onInspect: (attempt: string) => void}) {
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
  const liveRevision=useLiveVersion('schedule mydata clients day');
  useEffect(() => {
    void load();
  }, [liveRevision]);
  const plan = data?.plan,
    snap = data?.snapshot;
  const incomplete = plan && !plan.running && plan.outcome && plan.outcome !== 'complete';
  const rows = [...(snap?.documents || [])].reverse().filter((d) => !review || !d.clientId);
  if (!data && !error) return null;
  return (
    <details className="city-sync-panel">
      <summary>
        Αυτόματη ανάγνωση myDATA · {plan?.enabled ? 'Ενεργή' : 'Ανενεργή'}{' '}
        {incomplete ? ' · ' + states[plan.outcome!] : ''}
        {snap ? ' · Τελευταία πλήρης ανάγνωση ' + date(snap.captured_at) : ''}
      </summary>
      <p>
        Παραστατικά του εκδότη για τις τελευταίες 31 ημέρες. Έλεγχος για νέες διαβιβάσεις κάθε 30 λεπτά. Η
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
      {incomplete && (
        <div role="status">
          <strong>{plan.issue_source === 'received' ? 'Ληφθέντα' :
            plan.issue_source === 'transmitted' ? 'Διαβιβασθέντα' : 'Συγχρονισμός'}
            {plan.attempt_at && ' · ' + date(plan.attempt_at)}</strong>
          <p>{issues[plan.last_issue || ''] || 'Η αιτία θα καταγραφεί στην επόμενη εκτέλεση.'}</p>
          <p>{snap ? 'Τα παρακάτω στοιχεία προέρχονται από την προηγούμενη πλήρη ανάγνωση.' :
            'Δεν υπάρχει διαθέσιμη πλήρης ανάγνωση με τα τρέχοντα στοιχεία σύνδεσης.'}</p>
        </div>
      )}
      <div className="city-client-actions">
        <button className="button button-outline" disabled={busy} onClick={() => load()}>
          Ανανέωση κατάστασης
        </button>
        {incomplete && (plan.last_issue === 'unreadable' || plan.last_issue === 'conflict') && plan.attempt_at && (
          <button type="button" className="button button-outline" disabled={busy}
            onClick={() => onInspect(plan.attempt_at!)}>
            Έλεγχος ίδιας περιόδου (31 ημέρες)
          </button>
        )}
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
            {cityDate(snap.starts_on)} – {cityDate(snap.ends_on)} · {snap.documents.length} παραστατικά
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
                {recentTransmission(d,athensDay(new Date()))&&<b className="badge badge-red">NEW</b>} {cityDate(d.issue_date)} · {d.invoice_type} · MARK {d.mark}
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

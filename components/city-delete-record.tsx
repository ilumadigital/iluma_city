'use client';
import { useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { CityEditor } from './city-editor';

const labels = {
  agreement: 'συμφωνίας',
  proposal: 'προσφοράς',
  subscription: 'συνδρομής',
  renewal: 'ανανέωσης',
  payment: 'είσπραξης',
  deposit: 'καταθετηρίου',
  todo: 'εργασίας',
  invoice_task: 'εργασίας τιμολόγησης',
};
type Props = {
  kind: keyof typeof labels;
  id: string;
  title: string;
  version?: number;
  state?: string;
  paidCents?: string;
  paid?: string;
  disabled?: boolean;
  onDeleted: () => void;
};
export function DeleteRecord({
  kind,
  id,
  title,
  version,
  state,
  paidCents,
  paid,
  disabled,
  onDeleted,
}: Props) {
  const [open, show] = useState(false),
    [busy, lock] = useState(false),
    [error, fail] = useState('');
  const [reason, write] = useState(''),
    [confirmed, confirm] = useState(false);
  const heading = 'Διαγραφή ' + labels[kind];
  // Freeze the values shown at confirmation time, even if a live update arrives.
  const [snapshot, select] = useState({ version, state, paidCents, paid, title });
  const hasPayments = kind === 'agreement' && snapshot.paidCents !== '0';
  const mustConfirm = hasPayments || kind === 'payment';
  const notes: Record<keyof typeof labels,string> = {
    agreement: 'Η συμφωνία και οι δόσεις της θα αφαιρεθούν από τις λίστες και τα υπόλοιπα. Οι σύνδεσμοι πληρωμής θα απενεργοποιηθούν. Η προσφορά, το έργο και τα παραστατικά διατηρούνται.',
    proposal: 'Θα αφαιρεθεί μόνο αυτή η έκδοση και θα απενεργοποιηθεί ο σύνδεσμός της. Τυχόν συμφωνία διατηρείται.',
    subscription: 'Θα σταματήσουν οι επόμενες χρεώσεις και υπενθυμίσεις. Οι υπάρχουσες συμφωνίες, οφειλές και πληρωμές διατηρούνται.',
    renewal: 'Θα σταματήσουν οι επόμενες χρεώσεις και υπενθυμίσεις. Οι υπάρχουσες συμφωνίες, οφειλές και πληρωμές διατηρούνται.',
    payment: 'Το ποσό θα αφαιρεθεί από τις εισπράξεις με αντιλογισμό. Τυχόν συνδεδεμένες δόσεις θα εμφανιστούν ξανά ως οφειλές. Το καταθετήριο και το To Do τιμολόγησης θα αφαιρεθούν. Δεν γίνεται επιστροφή χρημάτων.',
    deposit: 'Το καταθετήριο θα αφαιρεθεί από τη λίστα και τον έλεγχο. Δεν επηρεάζονται οι εισπράξεις.',
    todo: 'Η εργασία θα αφαιρεθεί από τη λίστα, το ημερολόγιο και το αρχείο.',
    invoice_task: 'Η εργασία θα αφαιρεθεί και θα σταματήσουν οι υπενθυμίσεις. Η είσπραξη και τα παραστατικά διατηρούνται.',
  };
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!reason.trim() || busy || (mustConfirm && !confirmed)) return;
    lock(true);
    fail('');
    try {
      const response = await fetch(kind === 'todo' ? '/api/city/work' : '/api/city/financial', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({
          action: kind === 'todo' ? 'deleteTodo' : 'deleteRecord',
          kind,
          id,
          reason: reason.trim(),
          version: snapshot.version,
          state: snapshot.state,
          paidCents: snapshot.paidCents,
          keepPayments: hasPayments && confirmed,
          confirmReversal: kind === 'payment' && confirmed,
        }),
      });
      const result = await response.json();
      if (!response.ok || !result.deleted) throw Error(result.error || 'Η διαγραφή δεν επιβεβαιώθηκε.');
      show(false);
      onDeleted();
      window.dispatchEvent(new Event('city-refresh'));
    } catch (e) {
      fail(e instanceof Error ? e.message : 'Η διαγραφή δεν ολοκληρώθηκε.');
    } finally {
      lock(false);
    }
  }
  return (
    <>
      <button
        type="button"
        className="button button-red no-print"
        data-delete-record={kind}
        aria-label={heading+' · '+title}
        disabled={disabled || busy}
        onClick={() => {
          write('');
          fail('');
          confirm(false);
          select({ version, state, paidCents, paid, title });
          show(true);
        }}
      >
        {['payment','deposit','todo','invoice_task'].includes(kind) ? 'Διαγραφή' : heading}
      </button>
      {open &&
        createPortal(
          <CityEditor title={heading} busy={busy} error={error} dismiss={() => show(false)}>
            <form onSubmit={submit} className="city-removal">
              <strong>{snapshot.title}</strong>
              <p>{notes[kind]}</p>
              <label>
                Αιτιολογία διαγραφής *
                <textarea
                  required
                  maxLength={500}
                  rows={3}
                  value={reason}
                  onChange={(e) => write(e.target.value)}
                  placeholder="π.χ. Δοκιμαστική εγγραφή"
                  disabled={busy}
                />
              </label>
              {mustConfirm && (
                <label className="city-confirm-payment">
                  <input
                    type="checkbox"
                    required
                    disabled={busy}
                    checked={confirmed}
                    onChange={(e) => confirm(e.target.checked)}
                  />
                  {kind === 'payment'
                    ? 'Επιβεβαιώνω τη διαγραφή της είσπραξης των ' + snapshot.paid + '.'
                    : 'Καταλαβαίνω ότι οι πληρωμές ' + snapshot.paid + ' παραμένουν στο ιστορικό και το υπόλοιπο της συμφωνίας θα αφαιρεθεί.'}
                </label>
              )}
              <small>
                Η αιτιολογία, ο χρήστης και η ώρα θα καταγραφούν. Δεν υπάρχει αναίρεση από την εφαρμογή.
              </small>
              <div className="city-client-actions">
                <button
                  type="button"
                  className="button button-outline"
                  disabled={busy}
                  onClick={() => show(false)}
                >
                  Ακύρωση
                </button>
                <button
                  type="submit"
                  className="button button-red"
                  disabled={busy || !reason.trim() || (mustConfirm && !confirmed)}
                >
                  {busy ? 'Διαγραφή…' : 'Επιβεβαίωση διαγραφής'}
                </button>
              </div>
            </form>
          </CityEditor>,
          document.querySelector('.city-ui') ?? document.body,
        )}
    </>
  );
}

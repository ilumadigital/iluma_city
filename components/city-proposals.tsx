'use client';
import { useEffect, useState } from 'react';
import { WorkLookup } from './city-work';
import type { Proposal } from '@/lib/city-proposals';
import { statementMoney } from '@/lib/city-client-statement';
import { centsInput } from '@/lib/city-financial-fields';
import { receiptCents } from '@/lib/city-receipt-amounts';

const path = '/api/city/proposals';
const statuses: Record<string, string> = {
  accepted: 'Αποδεκτή',
  rejected: 'Απορρίφθηκε',
  withdrawn: 'Αποσύρθηκε',
  open: 'Ενεργή',
};
const blank = () => ({
  key: crypto.randomUUID(),
  client_id: '',
  client: '',
  title: '',
  description: '',
  vat: '0',
  expires_on: '',
  previous: '',
  items: [{ label: '', amount: '' }],
});
export function CityProposals() {
  const [draft, set] = useState<ReturnType<typeof blank> | null>(null);
  const [items, show] = useState<Proposal[]>([]);
  const [notice, message] = useState('');
  const [live, enable] = useState(false);
  const [busy, lock] = useState(false);
  const [revision, load] = useState(0);
  useEffect(() => {
    const a = new AbortController();
    void fetch(path, { signal: a.signal, cache: 'no-store' })
      .then(async (r) => {
        const body = await r.json();
        if (!r.ok) throw Error(body.error);
        if (!a.signal.aborted) {
          show(body.offers);
          enable(body.canSend);
        }
      })
      .catch((e) => {
        if (!a.signal.aborted) message(e.message);
      });
    return () => a.abort();
  }, [revision]);
  async function submit(input: unknown) {
    if (busy) return;
    lock(true);
    message('');
    try {
      const r = await fetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      });
      if (!r.ok) throw Error((await r.json()).error);
      const body = await r.json();
      set(null);
      load((n) => n + 1);
      message(
        body.delivery === 'review'
          ? 'Έλεγξε την αποστολή στον πάροχο.'
          : body.delivery === 'submitted'
            ? 'Ο πάροχος δέχτηκε το email.'
            : 'Η προσφορά ενημερώθηκε.',
      );
    } catch (e) {
      message(e instanceof Error ? e.message : 'Αποτυχία αποθήκευσης.');
    } finally {
      lock(false);
    }
  }
  return (
    <section className="panel">
      <header>
        <h2>Προσφορές</h2>
      </header>
      <div className="panel-body city-financial">
        <div className="city-client-actions">
          <button className="button button-green" disabled={!!draft || busy} onClick={() => set(blank())}>
            + Νέα προσφορά
          </button>
          <button
            className="button button-outline"
            onClick={() => {
              message('');
              load((n) => n + 1);
            }}
          >
            Ανανέωση
          </button>
        </div>
        {notice && <p role="status">{notice}</p>}
        {draft && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!draft.previous || confirm('Η προηγούμενη έκδοση θα αποσυρθεί. Συνέχεια;'))
                void submit(draft);
            }}
          >
            <fieldset disabled={busy}>
              <legend>{draft.previous ? 'Αναθεώρηση' : 'Στοιχεία προσφοράς'}</legend>
              <div className="city-financial-form">
                {draft.previous ? (
                  <strong>{draft.client}</strong>
                ) : (
                  <WorkLookup
                    type="client"
                    value={draft.client}
                    onPick={(h) => set({ ...draft, client_id: h?.id || '', client: h?.name || '' })}
                  />
                )}
                <label>
                  Τίτλος
                  <input
                    required
                    maxLength={160}
                    value={draft.title}
                    onChange={(e) => set({ ...draft, title: e.target.value })}
                  />
                </label>
                <label>
                  Ισχύει έως
                  <input
                    required
                    type="date"
                    value={draft.expires_on}
                    onChange={(e) => set({ ...draft, expires_on: e.target.value })}
                  />
                </label>
              </div>
              {draft.items.map((row, i) => (
                <div className="city-financial-form" key={i}>
                  <label>
                    Υπηρεσία {i + 1}
                    <input
                      required
                      maxLength={100}
                      value={row.label}
                      onChange={(e) =>
                        set({
                          ...draft,
                          items: draft.items.map((r, j) => (i === j ? { ...r, label: e.target.value } : r)),
                        })
                      }
                    />
                  </label>
                  <label>
                    Αξία προ ΦΠΑ (€)
                    <input
                      required
                      inputMode="decimal"
                      value={row.amount}
                      onChange={(e) =>
                        set({
                          ...draft,
                          items: draft.items.map((r, j) => (i === j ? { ...r, amount: e.target.value } : r)),
                        })
                      }
                    />
                  </label>
                  <button
                    type="button"
                    className="button button-outline"
                    disabled={draft.items.length === 1}
                    onClick={() => set({ ...draft, items: draft.items.filter((_, j) => j !== i) })}
                  >
                    Αφαίρεση
                  </button>
                </div>
              ))}
              <button
                type="button"
                className="button button-outline"
                disabled={draft.items.length >= 12}
                onClick={() => set({ ...draft, items: [...draft.items, { label: '', amount: '' }] })}
              >
                + Υπηρεσία
              </button>
              <div className="city-financial-form">
                <label>
                  Συνολικό ποσό ΦΠΑ (€)
                  <input
                    required
                    inputMode="decimal"
                    value={draft.vat}
                    onChange={(e) => set({ ...draft, vat: e.target.value })}
                  />
                </label>
                <label>
                  Περιγραφή και όροι για τον πελάτη
                  <textarea
                    value={draft.description}
                    maxLength={900}
                    onChange={(e) => set({ ...draft, description: e.target.value })}
                  />
                </label>
              </div>
              <p>
                Σύνολο με ΦΠΑ ·{' '}
                {statementMoney(
                  draft.items.reduce(
                    (s, i) => s + (receiptCents(i.amount) ?? BigInt(0)),
                    receiptCents(draft.vat) ?? BigInt(0),
                  ),
                )}
              </p>
              <button disabled={!draft.client_id} className="button button-green">
                Δημιουργία προσφοράς
              </button>{' '}
              <button type="button" className="button button-outline" onClick={() => set(null)}>
                Ακύρωση
              </button>
            </fieldset>
          </form>
        )}
        <p>
          Η αποδοχή δημιουργεί προσχέδιο συμφωνίας και κάρτα έργου. Κάθε σύνδεσμος επιτρέπει στον κάτοχό του
          να απαντήσει. Κοινοποίησέ τον μόνο στον παραλήπτη.
        </p>
        {items.map((o) => (
          <details key={o.id}>
            <summary>
              {o.client} · {o.title} · {statementMoney(BigInt(o.amount_cents))} · Έκδοση {o.revision} ·{' '}
              {o.state === 'open' && !o.active ? 'Έληξε' : statuses[o.state]}
            </summary>
            <p>
              Ισχύει έως {o.expires_on.split('-').reverse().join('/')}. {o.description}
            </p>
            {o.items.map((i, n) => (
              <p key={n}>
                {i.label} · {statementMoney(BigInt(i.cents))}
              </p>
            ))}
            <p>ΦΠΑ · {statementMoney(BigInt(o.vat_cents))}</p>
            {o.responded_by && (
              <p>
                Απάντηση από {o.responded_by} ·{' '}
                {o.resolved_at &&
                  new Date(o.resolved_at).toLocaleString('el-GR', { timeZone: 'Europe/Athens' })}
              </p>
            )}
            <div className="city-client-actions">
              <a className="button button-outline" href={'/clients/' + o.client_id + '?view=projects'}>
                Συμφωνίες πελάτη
              </a>
              {o.delivery_started && (
                <p>
                  {o.delivery_result === 'submitted'
                    ? 'Το email υποβλήθηκε στον πάροχο.'
                    : 'Εκκρεμεί επιβεβαίωση αποστολής. Έλεγξε τον πάροχο.'}
                </p>
              )}
              {o.link && live && o.email && !o.delivery_started && (
                <button
                  className="button button-green"
                  disabled={busy || !!draft}
                  onClick={() => {
                    if (
                      confirm('Να σταλεί ο σύνδεσμος για την προσφορά «' + o.title + '» στο ' + o.email + ';')
                    )
                      void submit({ action: 'send', id: o.id, email: o.email });
                  }}
                >
                  Αποστολή email στον πελάτη
                </button>
              )}
              {o.link && (
                <>
                  <a className="button button-outline" href={o.link} target="_blank" rel="noreferrer">
                    Προβολή
                  </a>
                  <button
                    className="button button-outline"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(o.link!);
                        message('Ο σύνδεσμος αντιγράφηκε.');
                      } catch {
                        message('Άνοιξε την προβολή και αντέγραψε τη διεύθυνση.');
                      }
                    }}
                  >
                    Αντιγραφή συνδέσμου
                  </button>
                  <a
                    className="button button-green"
                    href={
                      'mailto:' +
                      encodeURIComponent(o.email || '') +
                      '?subject=' +
                      encodeURIComponent('ILUMA · ' + o.title.replace(/[\r\n]/g, ' ')) +
                      '&body=' +
                      encodeURIComponent(
                        'Καλησπέρα σας,\n\nΜπορείτε να δείτε την προσφορά μας και να απαντήσετε έως ' +
                          o.expires_on.split('-').reverse().join('/') +
                          ' στον προσωπικό σύνδεσμο\n' +
                          o.link +
                          '\n\nΕυχαριστούμε,\nILUMA',
                      )
                    }
                  >
                    Σύνταξη email
                  </a>
                </>
              )}
              {o.active && !o.link && <p>Η πύλη δεν έχει ρυθμιστεί.</p>}
              {o.state === 'open' && (
                <>
                  <button
                    className="button button-outline"
                    disabled={busy || !!draft}
                    onClick={() =>
                      set({
                        ...blank(),
                        previous: o.id,
                        title: o.title,
                        client_id: o.client_id,
                        client: o.client,
                        expires_on: o.expires_on,
                        description: o.description,
                        vat: centsInput(o.vat_cents),
                        items: o.items.map((i) => ({ label: i.label, amount: centsInput(i.cents) })),
                      })
                    }
                  >
                    Νέα έκδοση
                  </button>
                  <button
                    className="button button-outline"
                    disabled={busy}
                    onClick={() => {
                      if (confirm('Απενεργοποίηση του συνδέσμου της προσφοράς;'))
                        void submit({ action: 'withdraw', id: o.id });
                    }}
                  >
                    Απόσυρση
                  </button>
                </>
              )}
            </div>
          </details>
        ))}
      </div>
    </section>
  );
}

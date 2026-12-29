'use client';
import { cityDate } from '@/lib/city-dates';
import {useLiveVersion} from './city-live';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { projectTotals, type WorkItem } from '@/lib/city-work-fields';

type Option = {
  id: string;
  title: string;
  draft: boolean;
  date: string;
  total: string;
  currency: string;
  version: number;
};

function money(cents: string | bigint, currency: string) {
  const n = BigInt(cents);
  return (
    (n / BigInt(100)).toLocaleString('el-GR') +
    ',' +
    String(n % BigInt(100)).padStart(2, '0') +
    ' ' +
    currency
  );
}

export function ProjectMoney({
  card,
  disabled,
  save,
}: {
  card: WorkItem;
  disabled: boolean;
  save: (input: unknown) => Promise<void>;
}) {
  const [open, setOpen] = useState(false),
    [error, setError] = useState(''),
    [options, setOptions] = useState<Option[]>();
  const lines = card.money || [];
  const hasBase = lines.some((l) => l.kind === 'base');
  const totals = projectTotals(lines);
  const canEdit = !card.archived && !disabled;
  const liveRevision=useLiveVersion('agreements payments');
  useEffect(() => {
    if (!open || card.archived) return;
    const abort = new AbortController();
    setError('');
    setOptions(undefined);
    void fetch('/api/city/work?project=' + card.id, { signal: abort.signal, cache: 'no-store' })
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw Error(body.error);
        if (!abort.signal.aborted) setOptions(body.options);
      })
      .catch(() => {
        if (!abort.signal.aborted)
          setError('Δεν φορτώθηκαν οι συμφωνίες. Κλείσε και άνοιξε ξανά την ενότητα.');
      });
    return () => abort.abort();
  }, [liveRevision,open, card]);
  return (
    <section aria-label={'Οικονομικά έργου ' + card.title} style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
      {totals.map(([currency, s]) => (
        <div key={currency}>
          <strong>Υπόλοιπο {money(s.total - s.paid, currency)}</strong>
          <div>
            Καταβλήθηκαν {money(s.paid, currency)} από {money(s.total, currency)}
          </div>
          {s.extras > BigInt(0) && <div>Από τη συνολική αξία, πρόσθετα {money(s.extras, currency)}</div>}
          <small>
            Ενεργά {money(s.due, currency)} · Επόμενες δόσεις {money(s.future, currency)}
          </small>
          {s.held > BigInt(0) && <div className="tone-red">Επισφαλή {money(s.held, currency)}</div>}
          {card.stage === 'Εξοφλημένο' && s.total > s.paid && (
            <div className="tone-red">Το στάδιο διαφέρει από το υπόλοιπο.</div>
          )}
        </div>
      ))}
      {lines.some((l) => l.draft) && <small>Προσχέδιο εκτός συνόλων</small>}
      <details onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary>Συμφωνίες έργου ({lines.length})</summary>
        {lines.map((l) => (
          <div key={l.link}>
            <strong>
              {l.kind === 'base' ? 'Κύρια' : 'Πρόσθετη'} · {l.title}
            </strong>
            <div>
              {l.draft ? 'Προσχέδιο ' : 'Πληρώθηκαν ' + money(l.paid, l.currency) + ' από '}
              {money(l.total, l.currency)}
            </div>
            {l.deposit && (
              <div>
                {l.draft
                  ? 'Πρώτη δόση ως προκαταβολή'
                  : 'Προκαταβολή · ' +
                    money(l.upfront_paid, l.currency) +
                    ' από ' +
                    money(l.upfront, l.currency)}
              </div>
            )}
            {canEdit && (
              <button
                type="button"
                className="button button-outline"
                onClick={() => {
                  if (
                    confirm(
                      'Αποσύνδεση της συμφωνίας «' +
                        l.title +
                        '» από την κάρτα; Οι κινήσεις και τα έγγραφα θα διατηρηθούν.',
                    )
                  )
                    void save({ action: 'unlink', id: card.id, version: card.version, link: l.link });
                }}
              >
                Αποσύνδεση
              </button>
            )}
          </div>
        ))}
        <Link href={'/clients/' + card.client_id + '?view=projects'}>Συμφωνίες και εισπράξεις πελάτη</Link>
        {!card.archived &&
          open &&
          (error ? (
            <p role="alert">{error}</p>
          ) : !options ? (
            <p role="status">Ανάκτηση…</p>
          ) : options.length === 0 ? (
            <p>
              Δεν υπάρχουν άλλες διαθέσιμες συμφωνίες. Για πρόσθετη εργασία, δημιούργησε συμφωνία στην καρτέλα
              του πελάτη.
            </p>
          ) : (
            <form
              key={lines.map((l) => l.link).join(',')}
              onSubmit={(e) => {
                e.preventDefault();
                const form = new FormData(e.currentTarget);
                const choice = options.find((a) => a.id === form.get('agreement'));
                if (choice && canEdit)
                  void save({
                    action: 'link',
                    id: card.id,
                    version: card.version,
                    kind: form.get('kind'),
                    agreement: choice.id,
                    agreementVersion: choice.version,
                    deposit: form.has('deposit'),
                  });
              }}
            >
              <fieldset disabled={!canEdit} style={{ minWidth: 0 }}>
                <legend>Σύνδεση συμφωνίας</legend>
                <label>
                  Συμφωνία
                  <select name="agreement" required defaultValue="" style={{ width: '100%', minWidth: 0 }}>
                    <option value="">Επίλεξε…</option>
                    {options.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.title} · {cityDate(a.date)} · {money(a.total, a.currency)} {a.draft ? '· Προσχέδιο' : ''}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Είδος
                  <select name="kind">
                    {!hasBase && <option value="base">Κύρια συμφωνία</option>}
                    <option value="extra">Πρόσθετη εργασία</option>
                  </select>
                </label>
                <label>
                  <input name="deposit" type="checkbox" /> Η πρώτη δόση είναι προκαταβολή
                </label>
                <button type="submit" className="button button-outline">
                  Σύνδεση
                </button>
              </fieldset>
            </form>
          ))}
      </details>
    </section>
  );
}

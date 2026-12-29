'use client';
import { CityDateInput } from './city-date-input';
import { useState } from 'react';
import { choices } from '@/lib/city-offer-options';
import {
  financialCurrencies,
  centsInput,
  type FinancialCurrency,
  type FinancialInstallmentDraft,
} from '@/lib/city-financial-fields';
import {
  line,
  unallocated,
  type Schedule,
  type Stage,
  type AgreementPrice,
  type priceTotals,
} from '@/lib/city-agreement-pricing';

export const money = (cents: string, currency: FinancialCurrency) =>
  new Intl.NumberFormat('el-GR', { style: 'currency', currency }).format(Number(cents) / 100);
type Totals = ReturnType<typeof priceTotals>;
type Plan = FinancialInstallmentDraft[];

export function Amounts({ price, totals }: { price: AgreementPrice; totals: Totals | null }) {
  const value = (cents?: string) => (cents ? money(cents, price.currency) : '—');
  return (
    <dl className="deal-totals" aria-live="polite">
      <div>
        <dt>Καθαρή αξία</dt>
        <dd>{value(totals?.netCents)}</dd>
      </div>
      <div>
        <dt>ΦΠΑ {price.manualVat === null && totals ? price.rate + '%' : ''}</dt>
        <dd>{value(totals?.vatCents)}</dd>
      </div>
      <div>
        <dt>Σύνολο με ΦΠΑ</dt>
        <dd>{value(totals?.totalCents)}</dd>
      </div>
    </dl>
  );
}

export function Pricing({
  price,
  setPrice,
  totals,
  error,
  service = false,
}: {
  price: AgreementPrice;
  setPrice: (p: AgreementPrice) => void;
  totals: Totals | null;
  error: string;
  service?: boolean;
}) {
  const edit = (patch: Partial<AgreementPrice>) => setPrice({ ...price, ...patch });
  const manual = !service && price.manualVat !== null;
  const heading = service ? 'Αξία ανά κύκλο χρέωσης' : 'Αξία συμφωνίας';
  return (
    <section className="deal-box" aria-label={heading}>
      <div className="deal-title">
        <h3>{heading}</h3>
        <div className="deal-switch" role="group" aria-label="Τι ποσό καταχωρίζεις">
          <button type="button" aria-pressed={!price.included} onClick={() => edit({ included: false })}>
            Χωρίς ΦΠΑ
          </button>
          <button type="button" aria-pressed={price.included} onClick={() => edit({ included: true })}>
            Με ΦΠΑ
          </button>
        </div>
      </div>
      <div className="deal-price-grid">
        <label>
          {price.included ? 'Τελικό ποσό με ΦΠΑ' : 'Ποσό χωρίς ΦΠΑ'} *
          <input
            required
            inputMode="decimal"
            maxLength={22}
            placeholder="0,00"
            value={price.amount}
            onChange={(e) => edit({ amount: e.target.value })}
          />
        </label>
        {manual ? (
          <label>
            Ποσό ΦΠΑ *
            <input
              inputMode="decimal"
              maxLength={22}
              required
              value={price.manualVat ?? ''}
              onChange={(e) => edit({ manualVat: e.target.value })}
            />
          </label>
        ) : (
          <label>
            ΦΠΑ (%) *
            <input
              inputMode="decimal"
              maxLength={6}
              required
              value={price.rate}
              onChange={(e) => edit({ rate: e.target.value })}
            />
          </label>
        )}
        <label>
          Νόμισμα
          <select
            value={price.currency}
            onChange={(e) => edit({ currency: e.target.value as FinancialCurrency })}
          >
            {financialCurrencies.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
      </div>
      <div className="deal-hint">
        <span>
          {manual
            ? 'Το ποσό ΦΠΑ παραμένει σταθερό.'
            : price.included
              ? 'Ο ΦΠΑ περιλαμβάνεται στο ποσό.'
              : 'Ο ΦΠΑ προστίθεται στο ποσό.'}
        </span>
        {!service && (
          <button
            className="deal-link"
            type="button"
            onClick={() => edit({ manualVat: manual ? null : totals ? centsInput(totals.vatCents) : '' })}
          >
            {manual ? 'Υπολογισμός με ποσοστό' : 'Χειροκίνητο ποσό ΦΠΑ'}
          </button>
        )}
      </div>
      <Amounts price={price} totals={totals} />
      {error && <p role="alert">{error}</p>}
    </section>
  );
}

type PaymentProps = {
  schedule: Schedule;
  setSchedule: (p: Schedule) => void;
  price: AgreementPrice;
  totals: Totals | null;
  preview: Plan | null;
  error: string;
  due: string;
  setDue: (s: string) => void;
  historical: boolean;
  today: string;
  paid: string;
  setPaid: (s: string) => void;
};
export function Payments({
  schedule,
  setSchedule,
  price,
  totals,
  preview,
  error,
  due,
  setDue,
  historical, today, paid, setPaid,
}: PaymentProps) {
  const { rows, kind, balance } = schedule;
  const [count, setCount] = useState(String(Math.max(rows.length, 2)));
  const { currency } = price;
  const total = BigInt(totals?.totalCents ?? 0);
  const presetPlans = currency === 'EUR' && total > BigInt(0) ? choices(total).slice(1) : [];
  const matching = presetPlans.find(
    (option) =>
      option.length === rows.length &&
      option.every((row, i) => row.value === rows[i].value && rows[i].basis === 'percent'),
  );
  const custom = kind === 'custom' || (kind === 'preset' && !matching);
  const shown = (i: number) => (preview?.[i] ? money(preview[i].amountCents, currency) : '—');
  function replace(next: Schedule['kind'], n: number, option?: Plan) {
    if (
      n < rows.length &&
      rows
        .slice(n)
        .some(
          (r, i) =>
            r.dueOn || r.receivedOn ||
            r.notes ||
            r.description ||
            r.milestone ||
            r.label !== (n + i ? 'Δόση ' + (n + i + 1) : 'Προκαταβολή'),
        ) &&
      !confirm('Θα αφαιρεθούν δόσεις με καταχωρισμένα στοιχεία. Συνέχεια;')
    )
      return;
    if (next === 'single' && rows.length) {
      setDue(rows[0].dueOn ?? '');
      setPaid(rows[0].receivedOn ?? '');
    }
    const newRows = Array.from({ length: n }, (_, i) => {
      const r = rows[i] ?? { ...line(i), dueOn: i === 0 ? due || null : null, receivedOn: i === 0 ? paid : '' };
      if (option) return { ...r, basis: option[i].basis, value: option[i].value };
      // Converting an automatic plan to a custom one keeps the figures currently shown.
      if (next === 'custom' && (kind === 'equal' || balance) && preview?.[i])
        return { ...r, basis: preview[i].basis, value: preview[i].value };
      return r;
    });
    if (next === 'equal') setCount(String(n));
    setSchedule({ kind: next, rows: newRows, balance: next === 'custom' && n > 1 });
  }
  function change(i: number, patch: Partial<Stage>) {
    setSchedule({ ...schedule, rows: rows.map((r, j) => (i === j ? { ...r, ...patch } : r)) });
  }
  function numbered(list: Stage[]) {
    return list.map((r, j) => (/^Δόση \d+$/.test(r.label) ? { ...r, label: 'Δόση ' + (j + 1) } : r));
  }
  function move(i: number, by: number) {
    const next = rows.slice();
    const last = rows.length - 1;
    const movingRemainder = balance && (i === last || i + by === last);
    if (movingRemainder) {
      if (!preview) return;
      next[last] = { ...next[last], basis: 'fixed', value: preview[last].value };
    }
    [next[i], next[i + by]] = [next[i + by], next[i]];
    setSchedule({ kind: 'custom', rows: numbered(next), balance: balance && !movingRemainder });
  }
  function remove(i: number) {
    if (rows.length === 1) {
      replace('single', 0);
      return;
    }
    const rest = rows.filter((_, j) => i !== j);
    if (rest.length === 1 && balance) rest[0] = { ...rest[0], basis: 'percent', value: '100' };
    setSchedule({ kind: 'custom', rows: numbered(rest), balance: balance && rest.length > 1 });
  }
  let difference: bigint | null = null;
  if (custom && totals && !balance)
    try {
      difference = unallocated(total, rows);
    } catch {}
  const countInvalid = kind === 'equal' && Number(count) !== rows.length;
  return (
    <section className="deal-box deal-payments" aria-label="Πλάνο πληρωμής">
      <div className="deal-title">
        <h3>Τρόπος πληρωμής</h3>
        {preview && (
          <span className="deal-subtle">
            {preview.length === 1 ? 'Εφάπαξ' : 'Πρώτη δόση'} · <b>{shown(0)}</b>
          </span>
        )}
      </div>
      <div className="deal-modes" role="group" aria-label="Επιλογή πλάνου">
        <button type="button" aria-pressed={kind === 'single'} onClick={() => replace('single', 0)}>
          Εφάπαξ<small>100%</small>
        </button>
        {presetPlans.map((option) => (
          <button
            type="button"
            key={option.length}
            aria-pressed={kind === 'preset' && matching === option}
            onClick={() => replace('preset', option.length, option)}
          >
            {option.length} δόσεις
            <small>{option.map((item) => item.value).join(' / ')}%</small>
          </button>
        ))}
        <button
          type="button"
          aria-pressed={kind === 'equal'}
          onClick={() => replace('equal', Math.max(2, rows.length))}
        >
          Ισόποσες<small>Ίσα ποσά</small>
        </button>
        <button
          type="button"
          aria-pressed={custom}
          onClick={() => {
            if (!custom) replace('custom', Math.max(2, rows.length));
          }}
        >
          Δικό μου πλάνο<small>Ποσά ή ποσοστά</small>
        </button>
      </div>
      {kind === 'equal' && (
        <div className="deal-count">
          <label>
            Πλήθος δόσεων
            <input
              type="number"
              inputMode="numeric"
              min="2"
              max="100"
              step="1"
              required
              value={count}
              onChange={(e) => {
                const value = e.target.value,
                  n = Number(value);
                if (Number.isInteger(n) && n >= 2 && n <= 100) replace('equal', n);
                else setCount(value);
              }}
            />
          </label>
          <span>
            {countInvalid
              ? 'Επίλεξε από 2 έως 100 δόσεις.'
              : 'Αν περισσεύουν λεπτά, μοιράζονται στις πρώτες δόσεις.'}
          </span>
        </div>
      )}
      {kind === 'single' ? (
        <label className="deal-due">
          {historical ? 'Ημερομηνία πληρωμής *' : 'Λήξη πληρωμής (προαιρετική)'}
          <CityDateInput required={historical} max={historical ? today : undefined}
            value={historical ? paid : due} onValueChange={iso => (historical ? setPaid : setDue)(iso)} />
        </label>
      ) : (
        <>
          {custom && rows.length > 1 && (
            <label className="deal-check">
              <input
                type="checkbox"
                checked={balance}
                onChange={(e) => {
                  const last = rows.length - 1;
                  setSchedule({
                    ...schedule,
                    balance: e.target.checked,
                    rows: rows.map((r, i) =>
                      i === last && !e.target.checked && preview?.[i]
                        ? { ...r, basis: 'fixed', value: preview[i].value }
                        : r,
                    ),
                  });
                }}
              />
              Υπολόγισε αυτόματα την τελευταία δόση από το υπόλοιπο
            </label>
          )}
          <div className="deal-stages">
            {rows.map((row, i) => {
              const remainder = balance && i === rows.length - 1;
              return (
                <div key={row.key} className="deal-stage">
                  <div className="deal-stage-main" data-edit={custom && !remainder}>
                    <div className="deal-label">
                      <span>{i + 1}</span>
                      <b>{row.label || 'Δόση ' + (i + 1)}</b>
                    </div>
                    {custom && !remainder ? (
                      <div className="deal-value">
                        <label>
                          <span className="deal-sr">Τύπος δόσης {i + 1}</span>
                          <select
                            value={row.basis}
                            onChange={(e) =>
                              change(i, {
                                basis: e.target.value === 'percent' ? 'percent' : 'fixed',
                                value: '',
                              })
                            }
                          >
                            <option value="fixed">{currency === 'EUR' ? '€' : currency}</option>
                            <option value="percent">%</option>
                          </select>
                        </label>
                        <label>
                          <span className="deal-sr">
                            {row.basis === 'fixed' ? 'Ποσό' : 'Ποσοστό'} δόσης {i + 1}
                          </span>
                          <input
                            required
                            inputMode="decimal"
                            placeholder={row.basis === 'fixed' ? '0,00' : '0'}
                            maxLength={20}
                            value={row.value}
                            onChange={(e) => change(i, { value: e.target.value })}
                          />
                        </label>
                      </div>
                    ) : (
                      <span className="deal-basis">
                        {remainder ? 'Υπόλοιπο' : kind === 'equal' ? 'Ίσο ποσό' : row.value + '%'}
                      </span>
                    )}
                    <label className="deal-date">
                      {historical ? <span>Πληρωμή δόσης {i + 1} *</span> : <span className="deal-sr">Λήξη δόσης {i + 1}</span>}
                      <CityDateInput
                        required={historical}
                        max={historical ? today : undefined}
                        title={historical ? 'Ημερομηνία πληρωμής' : 'Προαιρετική λήξη'}
                        value={(historical ? row.receivedOn : row.dueOn) ?? ''}
                        onValueChange={iso => change(i, historical ? {receivedOn: iso} : {dueOn: iso || null})}
                      />
                    </label>
                    <strong className="deal-due-money">{countInvalid ? '—' : shown(i)}</strong>
                  </div>
                  <details>
                    <summary>
                      Στοιχεία δόσης{row.description || row.notes || row.milestone ? ' · συμπληρωμένα' : ''}
                    </summary>
                    <div className="deal-grid">
                      <label>
                        Ονομασία
                        <input
                          required
                          maxLength={120}
                          value={row.label}
                          onChange={(e) => change(i, { label: e.target.value })}
                        />
                      </label>
                      <label>
                        Ορόσημο
                        <input
                          maxLength={200}
                          value={row.milestone}
                          onChange={(e) => change(i, { milestone: e.target.value })}
                        />
                      </label>
                      <label>
                        Περιγραφή
                        <input
                          maxLength={1000}
                          value={row.description}
                          onChange={(e) => change(i, { description: e.target.value })}
                        />
                      </label>
                      <label>
                        Σημειώσεις
                        <input
                          maxLength={1000}
                          value={row.notes}
                          onChange={(e) => change(i, { notes: e.target.value })}
                        />
                      </label>
                    </div>
                    {custom && (
                      <div className="city-client-actions">
                        <button
                          type="button"
                          className="button button-outline"
                          disabled={!i || (balance && !preview && i === rows.length - 1)}
                          onClick={() => move(i, -1)}
                        >
                          Πάνω
                        </button>
                        <button
                          type="button"
                          className="button button-outline"
                          disabled={i === rows.length - 1 || (balance && !preview && i === rows.length - 2)}
                          onClick={() => move(i, 1)}
                        >
                          Κάτω
                        </button>
                        <button type="button" className="button button-red" onClick={() => remove(i)}>
                          Αφαίρεση δόσης
                        </button>
                      </div>
                    )}
                  </details>
                </div>
              );
            })}
          </div>
          {custom && (
            <button
              type="button"
              className="button button-outline deal-add"
              disabled={rows.length >= 100}
              onClick={() => {
                const list = [...rows];
                if (balance) list.splice(rows.length - 1, 0, line(rows.length - 1));
                else list.push(line(rows.length));
                setSchedule({ kind: 'custom', rows: numbered(list), balance });
              }}
            >
              + Προσθήκη δόσης
            </button>
          )}
        </>
      )}
      {difference !== null && difference !== BigInt(0) ? (
        <p role="alert">
          {difference > BigInt(0) ? 'Απομένουν ' : 'Υπέρβαση κατά '}
          {money(String(difference > BigInt(0) ? difference : -difference), currency)}. Έλεγξε τα ποσά.
        </p>
      ) : (
        error && <p role="alert">{error}</p>
      )}
      {!historical && <p className="deal-subtle">
        Η λήξη είναι προαιρετική.{' '}
        {kind === 'single'
          ? 'Η πληρωμή ενεργοποιείται στην οριστικοποίηση.'
          : 'Με την οριστικοποίηση ενεργοποιείται μόνο η πρώτη δόση. Τις επόμενες τις ενεργοποιείς εσύ.'}
      </p>}
    </section>
  );
}

import {
  agreementTotals,
  centsInput,
  financialAmount,
  FinancialInputError,
  installmentPlan,
  plannedCents,
  ratedTotals,
  type FinancialCurrency,
  type FinancialInstallmentDraft,
} from './city-financial-fields.ts';
import type { FinancialAgreement } from './city-financial-types.ts';

export type AgreementPrice = {
  amount: string;
  rate: string;
  included: boolean;
  currency: FinancialCurrency;
  manualVat: string | null;
};
export type Stage = Omit<FinancialInstallmentDraft, 'amountCents'> & { key: string };
export type Schedule = { kind: 'single' | 'preset' | 'equal' | 'custom'; rows: Stage[]; balance: boolean };

export function initialPrice(draft: FinancialAgreement | null): AgreementPrice {
  if (!draft) return { amount: '', rate: '24', included: false, currency: 'EUR', manualVat: null };
  // Don't infer a tax rate from rounded money or silently reprice older saved agreements.
  return {
    amount: centsInput(draft.vat_included ? draft.total_cents : draft.net_cents),
    rate:
      draft.vat_rate_bps == null ? '24' : centsInput(String(draft.vat_rate_bps)).replace(/\.?0+$/, '') || '0',
    included: draft.vat_included,
    currency: draft.currency,
    manualVat: draft.vat_rate_bps == null ? centsInput(draft.vat_cents) : null,
  };
}

// Accept unambiguous pasted values like 2.132,50 in addition to either decimal separator.
export const decimal = (text: string) =>
  /^\d{1,3}(?:\.\d{3})+,\d{1,2}$/.test(text.trim()) ? text.trim().replaceAll('.', '') : text.trim();
export function priceTotals(p: AgreementPrice) {
  return p.manualVat === null
    ? ratedTotals(decimal(p.amount), p.rate, p.included)
    : agreementTotals(decimal(p.amount), decimal(p.manualVat), p.included);
}

export function initialSchedule(draft: FinancialAgreement | null): Schedule {
  const rows = draft?.draft_plan ?? [];
  if (
    !rows.length ||
    (rows.length === 1 &&
      rows[0].label === 'Εφάπαξ εξόφληση' &&
      !rows[0].notes &&
      !rows[0].description &&
      !rows[0].milestone)
  )
    return { kind: 'single', rows: [], balance: false };
  return { kind: 'custom', balance: false, rows: rows.map((row, i) => ({ ...row, key: 'saved-' + i })) };
}
export function line(i: number): Stage {
  return {
    key: crypto.randomUUID(),
    label: i ? 'Δόση ' + (i + 1) : 'Προκαταβολή',
    basis: 'fixed',
    value: '',
    dueOn: null,
    activateOn: null,
    milestone: '',
    description: '',
    notes: '',
  };
}

// Use the same single rounded total as installmentPlan for mixed amounts and percentages.
export function unallocated(total: bigint, rows: Stage[]) {
  let fixed = BigInt(0),
    percent = BigInt(0);
  for (const [i, row] of rows.entries()) {
    const value = financialAmount(decimal(row.value), 'Δόση ' + (i + 1));
    if (row.basis === 'fixed') fixed += value;
    else percent += value;
  }
  if (percent > BigInt(10000)) throw new FinancialInputError('Τα ποσοστά ξεπερνούν το 100%.');
  return total - plannedCents(total, fixed, percent);
}
export function calculatePlan(total: bigint, schedule: Schedule, singleDue: string) {
  const { kind, balance, rows } = schedule;
  if (kind === 'single') return installmentPlan(total, [], singleDue);
  if (!rows.length) throw new FinancialInputError('Πρόσθεσε τουλάχιστον μία δόση.');
  const count = BigInt(rows.length);
  const stages = rows.map((row, i) => {
    if (kind === 'equal') {
      if (total < count) throw new FinancialInputError('Το ποσό δεν επαρκεί για τόσες δόσεις.');
      // Distribute indivisible cents deterministically, starting with the first payment.
      const price = total / count + (BigInt(i) < total % count ? BigInt(1) : BigInt(0));
      return { ...row, basis: 'fixed', value: centsInput(String(price)) };
    }
    if (balance && i === rows.length - 1) {
      const rest = unallocated(total, rows.slice(0, -1));
      if (rest <= BigInt(0)) throw new FinancialInputError('Χρειάζεται υπόλοιπο για την τελευταία δόση.');
      return { ...row, basis: 'fixed', value: centsInput(String(rest)) };
    }
    return { ...row, value: decimal(row.value) };
  });
  return installmentPlan(
    total,
    stages.map((row) => ({ ...row, activateOn: null })),
  );
}

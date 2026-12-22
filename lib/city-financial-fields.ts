import { isReceiptDate, receiptCents } from './city-receipt-amounts.ts';

export const financialCurrencies = ['EUR', 'GBP', 'USD'] as const;
export type FinancialCurrency = typeof financialCurrencies[number];
export const financialMethods = ['bank_transfer', 'cash', 'other'] as const;
export type FinancialMethod = typeof financialMethods[number];

const zero = BigInt(0);
const scale = BigInt(10000);
const max = BigInt('999999999999999');
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class FinancialInputError extends Error {}

export function financialId(value: unknown) {
  if (typeof value !== 'string' || !uuid.test(value)) throw new FinancialInputError('Μη έγκυρο αναγνωριστικό.');
  return value.toLowerCase();
}

export function financialCurrency(value: unknown): FinancialCurrency {
  if (value === 'EUR' || value === 'GBP' || value === 'USD') return value;
  throw new FinancialInputError('Επίλεξε υποστηριζόμενο νόμισμα.');
}

export function financialText(value: unknown, length: number, label: string, required = false) {
  const clean = typeof value === 'string' ? value.trim() : '';
  if (clean.length > length || clean.includes('\0') || (required && !clean))
    throw new FinancialInputError('Έλεγξε το πεδίο «' + label + '».');
  return clean;
}

function record(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new FinancialInputError('Μη έγκυρα στοιχεία συμφωνίας.');
  return value as Record<string, unknown>;
}

export function financialDate(value: unknown, label: string, required = false) {
  if (!required && (value === '' || value === null || value === undefined)) return null;
  if (!isReceiptDate(value)) throw new FinancialInputError('Έλεγξε την ημερομηνία «' + label + '».');
  return value;
}

// Exactly one mailbox per delivery. Do not accept address lists, display names or header separators.
export function validMailbox(value: string) {
  return value.length <= 254 && !/[\u0000-\u001f\u007f]/.test(value) &&
    /^[^\s@,;<>:"()[\]\\]+@[^\s@,;<>:"()[\]\\]+\.[^\s@,;<>:"()[\]\\]+$/u.test(value);
}

export function financialEmail(value: unknown, required = false) {
  if (!required && (value == null || value === '')) return null;
  if (typeof value !== 'string' || /[\r\n]/.test(value) || !validMailbox(value.trim()))
    throw new FinancialInputError('Συμπλήρωσε μία έγκυρη διεύθυνση email.');
  return value.trim();
}

export function financialAmount(value: unknown, label: string, allowZero = false) {
  const cents = typeof value === 'string' && value.length <= 20 ? receiptCents(value) : null;
  if (cents === null || cents > max || (!allowZero && cents === zero))
    throw new FinancialInputError('Έλεγξε το ποσό «' + label + '». Χρησιμοποίησε έως δύο δεκαδικά.');
  return cents;
}

export function plannedCents(total:bigint,fixed:bigint,percentages:bigint) {
  return fixed + (total * percentages + scale / BigInt(2)) / scale;
}

function amountsForPlan(total: bigint, entries: { basis: 'percent' | 'fixed'; value: string }[]) {
  let fixed = zero;
  let percentages = zero;
  const shares = entries.map(({ basis, value }, index) => {
    const units = financialAmount(value, 'Δόση ' + (index + 1));
    if (basis === 'fixed') {
      fixed += units;
      return { index, amount: units, remainder: zero };
    }
    if (units > scale) throw new FinancialInputError('Το ποσοστό κάθε δόσης πρέπει να είναι έως 100%.');
    percentages += units;
    const share = total * units;
    return { index, amount: share / scale, remainder: share % scale };
  });
  const expected = plannedCents(total,fixed,percentages);
  if (percentages > scale || expected !== total || (fixed === zero && percentages !== scale))
    throw new FinancialInputError('Το άθροισμα των δόσεων πρέπει να συμφωνεί με το συνολικό πληρωτέο ποσό.');

  let remaining = total - shares.reduce((sum, share) => sum + share.amount, zero);
  for (const share of [...shares].sort((a, b) => a.remainder === b.remainder ? a.index - b.index : a.remainder > b.remainder ? -1 : 1)) {
    if (remaining === zero) break;
    share.amount += BigInt(1);
    remaining -= BigInt(1);
  }
  if (shares.some(share => share.amount === zero)) throw new FinancialInputError('Κάθε δόση πρέπει να είναι τουλάχιστον ένα λεπτό.');
  return shares.map(share => String(share.amount));
}

// Rates use hundredths of one percent. Round once, in minor currency units.
export function vatForAmount(amount: bigint, rate: unknown, included=false) {
  const units=financialAmount(rate,'Συντελεστής ΦΠΑ',true);
  if(units>scale) throw new FinancialInputError('Ο συντελεστής ΦΠΑ πρέπει να είναι 0–100%.');
  const denominator=included?scale+units:scale;
  return {vat:(amount*units+denominator/BigInt(2))/denominator, units:Number(units)};
}

export function ratedTotals(value:unknown,rate:unknown,included:boolean){
  const amount=financialAmount(value,'Συμφωνημένο ποσό');
  const {vat,units}=vatForAmount(amount,rate,included);
  return {...agreementTotals(value,centsInput(String(vat)),included),vatRateBps:units};
}

export function agreementTotals(value: unknown, vat: unknown, vatIncluded: boolean) {
  const amount = financialAmount(value, 'Συμφωνημένο ποσό');
  const vatCents = financialAmount(vat, 'ΦΠΑ', true);
  const net = vatIncluded ? amount - vatCents : amount;
  const total = net + vatCents;
  if (net < zero || total > max) throw new FinancialInputError('Το συμφωνημένο ποσό και ο ΦΠΑ δεν συμφωνούν.');
  return { netCents: String(net), vatCents: String(vatCents), totalCents: String(total) };
}

export function installmentPlan(total: bigint, raw: unknown, singleDue: unknown = null) {
  if (!Array.isArray(raw) || raw.length > 100)
    throw new FinancialInputError('Μπορείς να καταχωρίσεις έως 100 δόσεις ανά συμφωνία.');
  if (!raw.length) return [{
    label: 'Εφάπαξ εξόφληση', basis: 'percent' as const, value: '100', amountCents: String(total),
    dueOn: financialDate(singleDue, 'Λήξη πληρωμής'), activateOn: null, milestone: '', description: '', notes: ''
  }];
  const entries = raw.map((entry, index) => {
    const row = record(entry);
    const basis = row.basis === 'percent' ? 'percent' as const : row.basis === 'fixed' ? 'fixed' as const : null;
    if (!basis) throw new FinancialInputError('Επίλεξε ποσό ή ποσοστό για κάθε δόση.');
    const dueOn = financialDate(row.dueOn, 'Λήξη δόσης');
    const activateOn = index === 0 ? null : financialDate(row.activateOn, 'Ενεργοποίηση δόσης');
    if (dueOn && activateOn && dueOn < activateOn)
      throw new FinancialInputError('Η λήξη δόσης πρέπει να είναι κατά ή μετά την ημερομηνία ενεργοποίησης.');
    return {
      basis, value: financialText(row.value, 20, 'Ποσό ή ποσοστό', true),
      label: financialText(row.label, 120, 'Ονομασία δόσης', true), dueOn, activateOn,
      milestone: financialText(row.milestone, 200, 'Ορόσημο'),
      description: financialText(row.description, 1000, 'Περιγραφή δόσης'),
      notes: financialText(row.notes, 1000, 'Σημειώσεις δόσης')
    };
  });
  const amounts = amountsForPlan(total, entries);
  return entries.map((entry, index) => ({ ...entry, amountCents: amounts[index] }));
}

export type FinancialInstallmentDraft = ReturnType<typeof installmentPlan>[number] & {receivedOn?: string};

function agreementPlan(raw: Record<string, unknown>, total: bigint): FinancialInstallmentDraft[] {
  const plan = installmentPlan(total, raw.installments, raw.singleDueOn);
  const rows = raw.installments as Record<string, unknown>[];
  if (raw.historical !== undefined && typeof raw.historical !== 'boolean')
    throw new FinancialInputError('Επίλεξε νέα ή παλιά συμφωνία.');
  if (!raw.historical) {
    if (rows.some(row => row.receivedOn != null))
      throw new FinancialInputError('Για ήδη εξοφλημένες δόσεις επίλεξε παλιά συμφωνία.');
    return plan;
  }
  if (raw.priorDeposit || raw.resolution || raw.singleDueOn)
    throw new FinancialInputError('Η παλιά συμφωνία χρειάζεται μόνο τις εξοφλημένες δόσεις.');
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Athens' }).format(new Date());
  return plan.map((item, index) => {
    const row = rows[index];
    const receivedOn = financialDate(row?.receivedOn, 'Πληρωμή δόσης ' + (index + 1), true)!;
    if (receivedOn > today)
      throw new FinancialInputError('Η πληρωμή της δόσης ' + (index + 1) + ' δεν μπορεί να είναι μελλοντική.');
    if (row.dueOn || row.activateOn)
      throw new FinancialInputError('Σε παλιά συμφωνία καταχώρισε μόνο την ημερομηνία πληρωμής.');
    return { ...item, receivedOn };
  });
}

export function agreementInput(input: unknown) {
  const raw = record(input);
  const clientId = financialId(raw.clientId);
  const startsOn = financialDate(raw.startsOn, 'Έναρξη');
  const endsOn = financialDate(raw.endsOn, 'Εκτιμώμενη ολοκλήρωση');
  if (startsOn && endsOn && endsOn < startsOn) throw new FinancialInputError('Η ολοκλήρωση προηγείται της έναρξης.');
  if (typeof raw.vatIncluded !== 'boolean') throw new FinancialInputError('Δήλωσε εάν το ποσό περιλαμβάνει ΦΠΑ.');
  const totals: ReturnType<typeof agreementTotals> & {vatRateBps?:number} = raw.vatRate===undefined
    ? agreementTotals(raw.amount, raw.vat, raw.vatIncluded)
    : ratedTotals(raw.amount, raw.vatRate, raw.vatIncluded);
  if(raw.vatRate!==undefined && raw.vat!==undefined && String(financialAmount(raw.vat,'ΦΠΑ',true))!==totals.vatCents)
    throw new FinancialInputError('Το ποσό ΦΠΑ δεν συμφωνεί με τον συντελεστή.');
  const recipientEmail = financialEmail(raw.recipientEmail);
  return {
    clientId,
    title: financialText(raw.title, 160, 'Τίτλος έργου', true),
    category: financialText(raw.category, 100, 'Κατηγορία'),
    description: financialText(raw.description, 3000, 'Περιγραφή έργου'),
    offerReference: financialText(raw.offerReference, 160, 'Αναφορά προσφοράς'),
    agreedOn: financialDate(raw.agreedOn, 'Συμφωνία', true)!,
    startsOn, endsOn, recipientEmail,
    notes: financialText(raw.notes, 3000, 'Σημειώσεις'),
    currency: financialCurrency(raw.currency),
    vatIncluded: raw.vatIncluded,
    ...totals,
    draftPlan: agreementPlan(raw, BigInt(totals.totalCents))
  };
}

export type FinancialAgreementInput = ReturnType<typeof agreementInput>;

export function financialVersion(value: unknown) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value >= 2147483647)
    throw new FinancialInputError('Μη έγκυρη έκδοση συμφωνίας.');
  return value;
}

export function centsInput(cents: string) {
  const digits = cents.padStart(3, '0');
  return digits.slice(0, -2) + '.' + digits.slice(-2);
}

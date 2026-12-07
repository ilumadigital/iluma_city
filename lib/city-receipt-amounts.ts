export type InvoiceReceipt = { id: string; cents: string; received_on: string; voided: boolean; batch_id?: string | null; financial_payment_id?: string | null };
export type InvoiceReceipts = {
  token: string | null;
  entries: InvoiceReceipt[];
  creditCents: string;
  creditMarks: string[];
  collectibleCents: string | null;
  creditReview: boolean;
};

export function receiptCents(amount: string): bigint | null {
  const euros = amount.trim().replace(',','.');
  if (!/^\d{1,13}(?:\.\d{1,2})?$/.test(euros)) return null;
  const [whole,fraction=''] = euros.split('.');
  return BigInt(whole+fraction.padEnd(2,'0'));
}

export function receivedCents(entries: InvoiceReceipt[]) {
  return entries.reduce((sum,entry)=>sum+(entry.voided?BigInt(0):BigInt(entry.cents)),BigInt(0));
}

export function allocateReceipt<T extends { balance: bigint }>(amount: bigint, invoices: T[]) {
  let remainder = amount;
  const allocations = [];
  for (const invoice of invoices) {
    if (remainder<=BigInt(0)) break;
    if (invoice.balance<=BigInt(0)) continue;
    const cents = remainder<invoice.balance ? remainder : invoice.balance;
    allocations.push({invoice,cents});
    remainder-=cents;
  }
  return {allocations,remainder};
}

export function isReceiptDate(value: unknown): value is string {
  if (typeof value!=='string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false;
  const date = new Date(value+'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10)===value;
}

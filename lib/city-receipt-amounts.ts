export type InvoiceReceipt = { id: string; cents: string; received_on: string; voided: boolean };
export type InvoiceReceipts = { token: string | null; entries: InvoiceReceipt[] };

export function receiptCents(amount: string): bigint | null {
  const euros = amount.trim().replace(',','.');
  if (!/^\d{1,13}(?:\.\d{1,2})?$/.test(euros)) return null;
  const [whole,fraction=''] = euros.split('.');
  return BigInt(whole+fraction.padEnd(2,'0'));
}

export function receivedCents(entries: InvoiceReceipt[]) {
  return entries.reduce((sum,entry)=>sum+(entry.voided?BigInt(0):BigInt(entry.cents)),BigInt(0));
}

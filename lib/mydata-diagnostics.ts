// Fixed keys only. Never include XML values or provider-supplied field names.
export const fieldLabels = {
  mark: 'ΜΑΡΚ', issuerVat: 'ΑΦΜ εκδότη', issueDate: 'Ημερομηνία έκδοσης',
  invoiceType: 'Τύπος παραστατικού', net: 'Καθαρή αξία', vat: 'ΦΠΑ', gross: 'Συνολική αξία'
};
export type InvoiceField = keyof typeof fieldLabels;
export type FieldIssues = Partial<Record<InvoiceField, number>>;
export const invoiceFields = Object.keys(fieldLabels) as InvoiceField[];

export function syncRange(attempt: string) {
  const to = new Intl.DateTimeFormat('sv-SE', {
    timeZone:'Europe/Athens',year:'numeric',month:'2-digit',day:'2-digit'
  }).format(new Date(attempt));
  const start = new Date(to+'T00:00:00Z');
  start.setUTCDate(start.getUTCDate()-30);
  return {from:start.toISOString().slice(0,10),to};
}

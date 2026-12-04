import type { MydataInvoice, MydataPage } from './mydata-parser.ts';

type BillingClient = { id: string; name: string; vat_country: string; vat_number: string };
export type MatchedInvoice = MydataInvoice & {
  client: Pick<BillingClient, 'id' | 'name'> | null;
  kind: 'invoice' | 'credit';
};

const invoiceTypes = new Set(['1.1', '1.2', '1.3', '1.6', '2.1', '2.2', '2.3', '2.4']);
const creditTypes = new Set(['5.1', '5.2']);

export async function collectMydataPages(first: MydataPage,
  next: (cursor: NonNullable<MydataPage['continuation']>) => Promise<MydataPage>,
  deadline: number) {
  const invoices = new Map<string, MydataInvoice>();
  const cancellations = new Map<string, string>();
  const visited = new Set<string>();
  let page = first;
  let pageCount = 0;
  let excludedMalformed = 0;
  let complete = false;
  for (;;) {
    pageCount++;
    excludedMalformed += page.skipped_invoice_elements;
    for (const invoice of page.invoices) {
      if (!invoices.has(invoice.mark)) invoices.set(invoice.mark, invoice);
      if (invoice.cancelled_by_mark) cancellations.set(invoice.mark, invoice.cancelled_by_mark);
    }
    for (const item of page.cancellations) cancellations.set(item.invoice_mark, item.cancellation_mark);
    if (!page.continuation) {
      complete = true;
      break;
    }
    const key = JSON.stringify(page.continuation);
    if (visited.has(key) || pageCount >= 8 || Date.now() >= deadline) break;
    visited.add(key);
    page = await next(page.continuation);
  }
  return { invoices: [...invoices.values()], cancellations, pageCount, complete, excludedMalformed };
}

export function matchMydataInvoices(
  batch: Awaited<ReturnType<typeof collectMydataPages>>, issuer: string, from: string, to: string,
  clients: BillingClient[]
) {
  const byVat = new Map(clients.map(client => [client.vat_country + ':' + client.vat_number, client]));
  const rows: MatchedInvoice[] = [];
  let filtered = 0;
  for (const invoice of batch.invoices) {
    const credit = creditTypes.has(invoice.invoice_type);
    if (invoice.issuer_vat !== issuer || invoice.issue_date < from || invoice.issue_date > to ||
        (!credit && !invoiceTypes.has(invoice.invoice_type))) {
      filtered++;
      continue;
    }
    const client = invoice.counterpart_country && invoice.counterpart_vat
      ? byVat.get(invoice.counterpart_country + ':' + invoice.counterpart_vat) : undefined;
    rows.push({
      ...invoice,
      cancelled_by_mark: batch.cancellations.get(invoice.mark) ?? null,
      kind: credit ? 'credit' : 'invoice',
      client: client ? { id: client.id, name: client.name } : null,
    });
  }
  rows.sort((a, b) => a.issue_date.localeCompare(b.issue_date) ||
    a.mark.length - b.mark.length || a.mark.localeCompare(b.mark));
  return { rows, filtered };
}

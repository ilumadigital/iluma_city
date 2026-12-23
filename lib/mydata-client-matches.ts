import { invoiceFields, type FieldIssues } from './mydata-diagnostics.ts';
import type { MydataInvoice, MydataPage } from './mydata-parser.ts';
import { receiptCents, receivedCents, type InvoiceReceipts } from './city-receipt-amounts.ts';

export type BillingClient = { email?:string|null; id: string; name: string; vat_country: string; vat_number: string };
export type MydataSource = 'transmitted' | 'received';
export type PeriodInvoice = MydataInvoice & { source: MydataSource };
type MydataBatch = Awaited<ReturnType<typeof collectMydataPages>>;
export type MatchedInvoice = MydataInvoice & {
  client: Pick<BillingClient, 'id' | 'name'> | null;
  kind: 'invoice' | 'credit';
};

const invoiceTypes = new Set(['1.1', '1.2', '1.3', '1.6', '2.1', '2.2', '2.3', '2.4']);
const creditTypes = new Set(['5.1', '5.2']);
export function isBillableInvoice(row: MydataInvoice) {
  return invoiceTypes.has(row.invoice_type) && !row.cancelled_by_mark;
}

export function relateMydataCredits(rows: PeriodInvoice[], issuer: string) {
  const issued=rows.filter(row=>isIssuedBy(row,issuer));
  const byMark=new Map(issued.map(row=>[row.mark,row]));
  const credits=new Map<string,{status:'linked'|'review'|'cancelled';invoices:PeriodInvoice[]}>();
  const creditsByInvoice=new Map<string,PeriodInvoice[]>();
  for (const credit of issued) {
    if (!creditTypes.has(credit.invoice_type)) continue;
    if (credit.cancelled_by_mark) {
      credits.set(credit.mark,{status:'cancelled',invoices:[]});
      continue;
    }
    const references=credit.related_marks??[];
    const invoices=references.flatMap(mark=>{
      const invoice=byMark.get(mark);
      return invoice&&isBillableInvoice(invoice)&&credit.counterpart_country&&credit.counterpart_vat&&
        credit.counterpart_country===invoice.counterpart_country&&credit.counterpart_vat===invoice.counterpart_vat
        ? [invoice] : [];
    });
    const linked=credit.invoice_type==='5.1'&&!credit.invalid_related_marks&&references.length===1&&
      invoices.length===1&&credit.issue_date>=invoices[0].issue_date;
    credits.set(credit.mark,{status:linked?'linked':'review',invoices});
    if (linked) {
      const target=invoices[0].mark;
      const matches=creditsByInvoice.get(target)??[];
      matches.push(credit);
      creditsByInvoice.set(target,matches);
    }
  }
  return {credits,creditsByInvoice};
}

export function calculateMydataCollectibles(rows: PeriodInvoice[], issuer: string) {
  const { credits, creditsByInvoice } = relateMydataCredits(rows,issuer);
  const review = new Set<string>();
  for (const row of rows) {
    if (row.invoice_type==='5.1' && credits.get(row.mark)?.status==='review') {
      for (const mark of row.related_marks ?? []) review.add(mark);
    }
  }
  const amounts = new Map<string,{creditCents:string;collectibleCents:string|null;creditMarks:string[];review:boolean}>();
  for (const row of rows) {
    if (!isIssuedBy(row,issuer) || !isBillableInvoice(row)) continue;
    const gross = receiptCents(row.gross);
    const matches = creditsByInvoice.get(row.mark) ?? [];
    let credit = BigInt(0);
    let needsReview = review.has(row.mark);
    for (const match of matches) {
      const cents = receiptCents(match.gross.replace(/^-/,''));
      if (cents===null) needsReview = true;
      else credit += cents;
    }
    if (gross===null || credit>gross) needsReview = true;
    amounts.set(row.mark,{
      creditCents:String(credit),
      collectibleCents:!needsReview && gross!==null ? String(gross-credit) : null,
      creditMarks:matches.map(match=>match.mark),
      review:needsReview
    });
  }
  return amounts;
}

// JSONB checkpoints can return the same invoice with a different property order.
function sameInvoice(a:MydataInvoice,b:MydataInvoice) {
  const keys=Object.keys(a) as (keyof MydataInvoice)[];
  return keys.length===Object.keys(b).length && keys.every(k=>a[k]===b[k] ||
    (k==='related_marks' && JSON.stringify(a[k])===JSON.stringify(b[k])));
}

export async function collectMydataPages(first: MydataPage,
  next: (cursor: NonNullable<MydataPage['continuation']>) => Promise<MydataPage>,
  deadline: number, options?: { pageLimit: number; keepPartial: boolean }) {
  const invoices = new Map<string, MydataInvoice>();
  const cancellations = new Map<string, string>();
  const visited = new Set<string>();
  let page = first;
  let pageCount = 0;
  const fieldIssues: FieldIssues = {};
  let excludedMalformed = 0;
  let unreadableCredits = 0;
  let unreadableInvoices = 0;
  let complete = false;
  let stop: 'cursor_repeat'|'page_limit'|'deadline'|'page_error'|null = null;
  let identical = 0, conflicting = 0;
  for (;;) {
    pageCount++;
    for (const key of invoiceFields) {
      const count = page.field_issues?.[key];
      if (count) fieldIssues[key] = (fieldIssues[key] ?? 0) + count;
    }
    excludedMalformed += page.skipped_invoice_elements;
    identical += page.identical_invoice_elements ?? 0;
    conflicting += page.conflicting_invoice_elements ?? 0;
    unreadableCredits += page.unreadable_credit_elements ?? 0;
    unreadableInvoices += page.unreadable_invoice_elements ?? 0;
    for (const invoice of page.invoices) {
      const prior = invoices.get(invoice.mark);
      if (!prior) invoices.set(invoice.mark, invoice);
      else if (!sameInvoice(prior,invoice)) conflicting++;
      else { identical++; excludedMalformed++; }
      if (invoice.cancelled_by_mark) cancellations.set(invoice.mark, invoice.cancelled_by_mark);
    }
    for (const item of page.cancellations) cancellations.set(item.invoice_mark, item.cancellation_mark);
    if (!page.continuation) {
      complete = true;
      break;
    }
    const key = JSON.stringify(page.continuation);
    if (visited.has(key)) { stop='cursor_repeat'; break; }
    if (pageCount >= (options?.pageLimit ?? 8)) { stop='page_limit'; break; }
    if (Date.now() >= deadline) { stop='deadline'; break; }
    visited.add(key);
    try {
      page = await next(page.continuation);
    } catch (error) {
      if (!options?.keepPartial) throw error;
      stop=Date.now() >= deadline ? 'deadline' : 'page_error';
      break;
    }
  }
  return { invoices: [...invoices.values()], cancellations, pageCount, complete, fieldIssues, excludedMalformed, unreadableCredits, unreadableInvoices, identical, conflicting, stop };
}

function byDateAndMark(a: MydataInvoice, b: MydataInvoice) {
  return a.issue_date.localeCompare(b.issue_date) ||
    a.mark.length - b.mark.length || a.mark.localeCompare(b.mark);
}

export function crossSourceConflicts(sent: MydataInvoice[], received: MydataInvoice[]) {
  const byMark = new Map(sent.map(row => [row.mark, row]));
  let conflicts = 0;
  for (const row of received) {
    const prior = byMark.get(row.mark);
    if (prior && !sameInvoice(prior,row)) conflicts++;
  }
  return conflicts;
}

export function mergeMydataPeriod(
  batches: Partial<Record<MydataSource, MydataBatch>>, from: string, to: string
) {
  const rows = new Map<string, PeriodInvoice>();
  const cancellations = new Map<string, string>();
  for (const source of ['transmitted', 'received'] as const) {
    const batch = batches[source];
    if (!batch) continue;
    for (const [mark, cancellation] of batch.cancellations) cancellations.set(mark, cancellation);
    for (const invoice of batch.invoices) {
      if (invoice.issue_date >= from && invoice.issue_date <= to && !rows.has(invoice.mark))
        rows.set(invoice.mark, {...invoice, source});
    }
  }
  return [...rows.values()].map(invoice => ({
    ...invoice, cancelled_by_mark: cancellations.get(invoice.mark) ?? null
  })).sort(byDateAndMark);
}

export function selectIssuedInvoices(rows: PeriodInvoice[], issuer: string,
  buyer: Pick<BillingClient, 'vat_country' | 'vat_number'>) {
  return rows.filter(row => isIssuedBy(row,issuer) &&
    row.counterpart_country === buyer.vat_country && row.counterpart_vat === buyer.vat_number);
}

export function isIssuedBy(row: MydataInvoice, issuer: string) {
  return (row.issuer_country === 'GR' || row.issuer_country === null) && row.issuer_vat === issuer;
}

export function billingVatKey(country: string, vat: string) {
  const iso=country.trim().toUpperCase();
  return (iso==='EL'?'GR':iso)+':'+vat.trim().toUpperCase().replace(/\s/g,'');
}

// Multiple clients with the same tax identity require manual review.
export function uniqueBillingClients(clients:BillingClient[]){
 const distinct=new Map<string,BillingClient>(),conflicts=new Set<string>();
 for(const client of clients){
  const key=billingVatKey(client.vat_country,client.vat_number);
  if(!client.vat_country.trim()||!client.vat_number.trim()||conflicts.has(key))continue;
  if(distinct.has(key)&&distinct.get(key)?.id!==client.id){distinct.delete(key);conflicts.add(key)}
  else distinct.set(key,client);
 }
 return distinct;
}

export function mydataReceivableBalance(invoice: PeriodInvoice, ledger: InvoiceReceipts | undefined, asOf:string) {
  if (!isBillableInvoice(invoice) || !ledger || ledger.collectibleCents===null || ledger.creditReview) return null;
  return BigInt(ledger.collectibleCents)-receivedCents(ledger.entries.filter(item=>item.received_on<=asOf));
}

type ClientReceivables = {
  client: BillingClient;
  balance: bigint;
  openInvoices: number;
  oldest: string | null;
  aging: bigint[];
  review: number;
};

export function summarizeClientReceivables(rows: PeriodInvoice[], issuer: string, asOf: string,
  clientsByVat: ReadonlyMap<string,BillingClient>, receipts: Record<string,InvoiceReceipts>) {
  const groups = new Map<string,ClientReceivables>();
  let unmatched = 0;
  const asOfMs = Date.parse(asOf+'T00:00:00Z');
  for (const invoice of rows) {
    if (invoice.issue_date>asOf || !isIssuedBy(invoice,issuer) || !isBillableInvoice(invoice)) continue;
    const client = invoice.counterpart_country && invoice.counterpart_vat
      ? clientsByVat.get(billingVatKey(invoice.counterpart_country,invoice.counterpart_vat)) : undefined;
    if (!client) {
      unmatched++;
      continue;
    }
    const group = groups.get(client.id) ?? {
      client,balance:BigInt(0),openInvoices:0,oldest:null,review:0,aging:Array<bigint>(4).fill(BigInt(0))
    };
    const remaining = mydataReceivableBalance(invoice,receipts[invoice.mark],asOf);
    if (remaining===null || remaining<BigInt(0)) group.review++;
    if (remaining!==null && remaining>BigInt(0)) {
      group.balance += remaining;
      group.openInvoices++;
      if (group.oldest===null || invoice.issue_date<group.oldest) group.oldest=invoice.issue_date;
      const days = (asOfMs-Date.parse(invoice.issue_date+'T00:00:00Z'))/86_400_000;
      const bucket = Math.min(3,Math.floor(Math.max(0,days-1)/30));
      group.aging[bucket] += remaining;
    }
    if (group.openInvoices || group.review) groups.set(client.id,group);
  }
  const clients = [...groups.values()].sort((a,b)=>a.balance===b.balance
    ? a.client.name.localeCompare(b.client.name,'el') : a.balance>b.balance ? -1 : 1);
  return {clients,unmatched};
}

export function summarizeBilledInvoices(rows: PeriodInvoice[]) {
  let count = 0;
  const amounts = {net:BigInt(0),vat:BigInt(0),gross:BigInt(0)};
  for (const row of rows) {
    const credit = creditTypes.has(row.invoice_type);
    if (row.cancelled_by_mark || (!credit && !invoiceTypes.has(row.invoice_type))) continue;
    count++;
    for (const field of ['net','vat','gross'] as const) {
      const raw = row[field];
      const [whole,fraction=''] = raw.replace(/^-/,'').split('.');
      const cents = BigInt(whole+fraction.padEnd(2,'0'));
      amounts[field] += credit || raw.startsWith('-') ? -cents : cents;
    }
  }
  return {count,...amounts};
}

function digitDistance(input: string, vat: string) {
  let previous = Array.from({length:vat.length+1},(_,index)=>index);
  for (const [index,digit] of [...input].entries()) {
    const current = [index+1];
    for (let column=1;column<=vat.length;column++)
      current[column] = Math.min(previous[column]+1,current[column-1]+1,
        previous[column-1]+(digit===vat[column-1]?0:1));
    previous = current;
  }
  return previous[vat.length];
}

export function customerVatOptions(clients: BillingClient[], input: string) {
  const nameSearch = (value:string) => value.toLocaleLowerCase('el').normalize('NFD')
    .replace(/\p{M}/gu,'').replace(/ς/g,'σ').trim().replace(/\s+/g,' ');
  const query = input.trim().toUpperCase().replace(/\s/g, '');
  if (!query) return clients.map(client => ({client, difference: 0}));
  const name = nameSearch(input);
  const digits = query.replace(/^(EL|GR)/, '');
  return clients.flatMap(client => {
    if (query === client.vat_number || query === client.vat_country + client.vat_number ||
        (client.vat_country === 'GR' && digits === client.vat_number))
      return [{client, difference: 0}];
    if (client.vat_country !== 'GR' || !/^\d{7,11}$/.test(digits))
      return nameSearch(client.name).includes(name) ? [{client,difference:0}] : [];
    const difference = digitDistance(digits,client.vat_number);
    return difference <= 2 ? [{client, difference}] : [];
  }).sort((a,b) => a.difference - b.difference);
}

export function matchMydataInvoices(
  batch: Pick<MydataBatch,'invoices'|'cancellations'>, issuer: string, from: string, to: string,
  clients: BillingClient[]
) {
  const byVat = uniqueBillingClients(clients);
  const rows: MatchedInvoice[] = [];
  let filtered = 0;
  for (const invoice of batch.invoices) {
    const credit = creditTypes.has(invoice.invoice_type);
    if (invoice.issuer_vat !== issuer || (invoice.issuer_country && invoice.issuer_country !== 'GR') ||
        invoice.issue_date < from || invoice.issue_date > to ||
        (!credit && !invoiceTypes.has(invoice.invoice_type))) {
      filtered++;
      continue;
    }
    const client = invoice.counterpart_country && invoice.counterpart_vat
      ? byVat.get(billingVatKey(invoice.counterpart_country,invoice.counterpart_vat)) : undefined;
    rows.push({
      ...invoice,
      cancelled_by_mark: batch.cancellations.get(invoice.mark) ?? null,
      kind: credit ? 'credit' : 'invoice',
      client: client ? { id: client.id, name: client.name } : null,
    });
  }
  rows.sort(byDateAndMark);
  return { rows, filtered };
}

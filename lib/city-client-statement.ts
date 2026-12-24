import { receiptCents, receivedCents, type InvoiceReceipt } from './city-receipt-amounts.ts';
import { calculateMydataCollectibles, isBillableInvoice, relateMydataCredits, summarizeBilledInvoices,
  type PeriodInvoice } from './mydata-client-matches.ts';

export type StatementReceipt = InvoiceReceipt & {invoice_mark:string};
export type CityMovement={id:string;date:string;kind:'city';category:'payment'|'request'|'planned'|'reversal';cents:string;currency:string;label:string;mark:string;due:string|null;remaining:string|null};
export type ClientInvoiceFiles = Record<string,{filename:string;version:string;day:string}>;
export type ClientStatement = {
  files?:ClientInvoiceFiles;
  city?:CityMovement[];
  invoices:PeriodInvoice[];
  receipts:StatementReceipt[];
  issuerVat:string|null;
  asOf:string;
  complete:boolean;
  notice:string|null;
};

export const statementPageSize=20;

export function statementDocumentLabel(invoice:PeriodInvoice) {
  const number=[invoice.series,invoice.serial].filter(Boolean).join(' / ');
  return invoice.invoice_type+(number?' · '+number:'');
}

export function statementByNewest(a:{date:string;mark:string},b:{date:string;mark:string}) {
  return b.date.localeCompare(a.date)||b.mark.length-a.mark.length||b.mark.localeCompare(a.mark);
}

export function statementAmount(value:string) {
  const cents=receiptCents(value.replace(/^-/,''));
  return cents===null ? null : value.startsWith('-') ? -cents : cents;
}

export function buildClientStatement(data:ClientStatement) {
  const docs=new Map(data.invoices.map(invoice=>[invoice.mark,invoice]));
  const receiptsByMark=new Map<string,StatementReceipt[]>();
  for (const receipt of data.receipts) {
    if (receipt.received_on>data.asOf) continue;
    const entries=receiptsByMark.get(receipt.invoice_mark)??[];
    entries.push(receipt);
    receiptsByMark.set(receipt.invoice_mark,entries);
  }
  const settlement=calculateMydataCollectibles(data.invoices,data.issuerVat??'');
  const related=relateMydataCredits(data.invoices,data.issuerVat??'');
  const receipts=data.receipts.map(receipt=>{
    const invoice=docs.get(receipt.invoice_mark);
    return {
      ...receipt,
      kind:'receipt' as const, date:receipt.received_on, mark:receipt.invoice_mark,
      label:invoice?statementDocumentLabel(invoice):null,
      future:receipt.received_on>data.asOf
    };
  }).sort(statementByNewest);

  const review=new Set<string>();
  let outstanding=BigInt(0);
  let excess=BigInt(0);
  const documents=data.invoices.map(invoice=>{
    const amount=settlement.get(invoice.mark);
    const paid=receivedCents(receiptsByMark.get(invoice.mark)??[]);
    const remaining=data.complete && amount && amount.collectibleCents!==null
      ? BigInt(amount.collectibleCents)-paid : null;
    if (isBillableInvoice(invoice) && remaining!==null && remaining>BigInt(0)) outstanding+=remaining;
    if (remaining!==null && remaining<BigInt(0)) excess-=remaining;
    const needsReview=related.credits.get(invoice.mark)?.status==='review' || amount?.review ||
      (remaining!==null && remaining<BigInt(0)) || (!!invoice.cancelled_by_mark && paid>BigInt(0));
    if (needsReview) review.add(invoice.mark);
    return {
      invoice,kind:'document' as const,date:invoice.issue_date,mark:invoice.mark,
      label:statementDocumentLabel(invoice),paid,remaining,
      credit:data.complete && amount?.collectibleCents!=null ? BigInt(amount.creditCents) : null,
      review:!!needsReview
    };
  }).sort(statementByNewest);

  const unlinked=receipts.filter(receipt=>!receipt.voided&&!receipt.future&&!docs.has(receipt.mark));
  for (const receipt of unlinked) review.add(receipt.mark);

  // Linked invoice allocations are references to the payment, not a second cash movement.
  const posted=new Set(data.city?.map(row=>row.id));
  const cash=receipts.filter(item=>!item.financial_payment_id||!posted.has(item.financial_payment_id));
  const movements=[...documents,...cash,...(data.city??[])].sort((a,b)=>statementByNewest(a,b));
  return {
    documents,receipts,
    movements,
    billed:data.complete?summarizeBilledInvoices(data.invoices).gross:null,
    received:receivedCents(receipts.filter(receipt=>!receipt.future)),
    outstanding:data.complete?outstanding:null,
    excess,review:review.size
  };
}

const numberFormat=new Intl.NumberFormat('el-GR',{style:'currency',currency:'EUR'});

export function statementMoney(cents:bigint|null,currency='EUR') {
  if (cents===null) return '—';
  const zero=BigInt(0);
  const hundred=BigInt(100);
  const whole=cents/hundred;
  const fraction=String((cents<zero?-cents:cents)%hundred).padStart(2,'0');
  const formatter=currency==='EUR'?numberFormat:new Intl.NumberFormat('el-GR',{style:'currency',currency});
  return formatter.formatToParts(whole===zero&&cents<zero?-0:whole)
    .map(part=>part.type==='fraction'?fraction:part.value).join('');
}

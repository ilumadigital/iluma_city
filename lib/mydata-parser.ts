import type { FieldIssues, InvoiceField } from './mydata-diagnostics.ts';
import { XMLParser, XMLValidator } from 'fast-xml-parser';

export const MAX_MYDATA_XML_BYTES = 8 * 1024 * 1024;
const MAX_XML_DEPTH = 64;

const xmlEntities: Readonly<Record<string, string>> = {
  amp: '&', lt: '<', gt: '>', apos: "'", quot: '"'
};

function decodeXmlText(value: string): string {
  return value.replace(/&(amp|lt|gt|apos|quot|#\d{1,7}|#x[0-9a-fA-F]{1,6});/g, (entity, name: string) => {
    if (!name.startsWith('#')) return xmlEntities[name];
    const code = name.startsWith('#x') ? parseInt(name.slice(2), 16) : Number(name.slice(1));
    if (code === 9 || code === 10 || code === 13
      || (code >= 0x20 && code <= 0xd7ff)
      || (code >= 0xe000 && code <= 0xfffd)
      || (code >= 0x10000 && code <= 0x10ffff)) return String.fromCodePoint(code);
    throw new Error('INVALID_MYDATA_XML');
  });
}

const xmlParser = new XMLParser({
  ignoreAttributes: true,
  ignoreDeclaration: true,
  ignorePiTags: true,
  removeNSPrefix: true,
  parseTagValue: false,
  // Decode only predefined XML references. The parser leaves CDATA literal.
  entityDecoder: {
    decode: decodeXmlText,
    addInputEntities() {},
    setExternalEntities() {},
    reset() {},
    setXmlVersion() {}
  },
  maxNestedTags: MAX_XML_DEPTH
});

type Node = Record<string, unknown>;
const requestedDocMembers = new Set([
  'continuationToken', 'invoicesDoc', 'cancelledInvoicesDoc',
  'incomeClassificationsDoc', 'expensesClassificationsDoc', 'paymentMethodsDoc'
]);
export type MydataInvoice = {
  mark: string; uid: string | null;
  issuer_vat: string; issuer_country: string | null; issuer_name: string | null; counterpart_vat: string | null;
  counterpart_country: string | null; counterpart_name: string | null; issue_date: string;
  invoice_type: string; series: string | null; serial: string | null;
  net: string; vat: string; gross: string;
  cancelled_by_mark: string | null;
  related_marks: string[];
  invalid_related_marks: boolean;
};
export type MydataCancellation = { invoice_mark: string; cancellation_mark: string };
export type MydataPage = {
  invoices: MydataInvoice[]; cancellations: MydataCancellation[];
  continuation: { nextPartitionKey: string; nextRowKey: string } | null;
  total_invoice_elements: number; skipped_invoice_elements: number;
  unreadable_credit_elements: number;
  unreadable_invoice_elements: number;
  field_issues?: FieldIssues;
  identical_invoice_elements?: number;
  conflicting_invoice_elements?: number;
};

function isObj(input: unknown): input is Node {
  return typeof input === 'object' && input !== null && !Array.isArray(input);
}
function obj(input: unknown): Node {
  return isObj(input) ? input : {};
}
function text(input: unknown): string {
  return typeof input === 'string' || typeof input === 'number' ? String(input).trim() : '';
}
function list(input: unknown): unknown[] {
  return input === null || input === undefined ? [] : Array.isArray(input) ? input : [input];
}
function mark(input: unknown): string | null {
  const value = text(input);
  return /^[0-9]{1,20}$/.test(value) && /[1-9]/.test(value)
    ? value.replace(/^0+/, '') : null;
}
function money(input: unknown): string | null {
  // Strip only redundant decimal notation. Never round a sub-cent value.
  const value = text(input).replace(/^\+(?=\d)/,'').replace(/(\.\d{2})0+$/,'$1');
  if (!/^-?[0-9]{1,13}(?:\.[0-9]{1,2})?$/.test(value)) return null;
  return value;
}
function isIssueDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function countryCode(input: unknown): string | null {
  const code = text(input).toUpperCase();
  return code === 'EL' ? 'GR' : /^[A-Z]{2}$/.test(code) ? code : null;
}

function vatNumber(input: unknown, country: string | null): string | null {
  let value = text(input).toUpperCase().replace(/\s/g, '');
  if (country && value.startsWith(country)) value = value.slice(2);
  else if (country === 'GR' && value.startsWith('EL')) value = value.slice(2);
  const valid = country === 'GR' ? /^\d{9}$/.test(value) : /^[A-Z0-9]{2,32}$/.test(value);
  return valid && /[1-9A-Z]/.test(value) ? value : null;
}

function parseInvoice(input: unknown, issues: FieldIssues): MydataInvoice | null {
  const item = obj(input);
  const issuer = obj(item.issuer);
  const counterpart = obj(item.counterpart);
  const header = obj(item.invoiceHeader);
  const summary = obj(item.invoiceSummary);
  const invoiceMark = mark(item.mark);
  const issuerCountry = countryCode(issuer.country);
  const issuerVat = vatNumber(issuer.vatNumber, issuerCountry);
  const issuerName = text(issuer.name);
  // Preserve the invoice's calendar day even when xs:date includes a zone.
  const issueDate = text(header.issueDate).replace(
    /^(\d{4}-\d{2}-\d{2})(?:Z|[+-](?:(?:0\d|1[0-3]):[0-5]\d|14:00))$/, '$1'
  );
  const type = text(header.invoiceType);
  const net = money(summary.totalNetValue);
  const vat = money(summary.totalVatAmount);
  const gross = money(summary.totalGrossValue);
  const validDate = isIssueDate(issueDate);
  const validType = type.length > 0 && type.length <= 12;
  if (!invoiceMark || !issuerVat || !validDate || !validType || !net || !vat || !gross) {
    const count = (field: InvoiceField) => { issues[field] = (issues[field] ?? 0) + 1; };
    if (!invoiceMark) count('mark');
    if (!issuerVat) count('issuerVat');
    if (!validDate) count('issueDate');
    if (!validType) count('invoiceType');
    if (!net) count('net');
    if (!vat) count('vat');
    if (!gross) count('gross');
    return null;
  }
  const country = countryCode(counterpart.country);
  const partyName = text(counterpart.name);
  const related = list(header.correlatedInvoices).map(mark);
  return {
    mark:invoiceMark, uid:text(item.uid) || null, issuer_vat:issuerVat,
    issuer_country:issuerCountry, issuer_name:issuerName && issuerName.length<=200 ? issuerName : null,
    counterpart_country:country, counterpart_vat:vatNumber(counterpart.vatNumber,country),
    counterpart_name:partyName && partyName.length <= 200 ? partyName : null,
    issue_date:issueDate, invoice_type:type,
    series:text(header.series).slice(0,50) || null,
    serial:text(header.aa).slice(0,50) || null,
    net,vat,gross, cancelled_by_mark:mark(item.cancelledByMark),
    related_marks:[...new Set(related.filter((value):value is string=>value!==null))],
    invalid_related_marks:related.includes(null)
  };
}

export function parseMydataDocument(xml: string): { root: string; value: unknown } {
  if (Buffer.byteLength(xml, 'utf8') > MAX_MYDATA_XML_BYTES || /<!DOCTYPE|<!ENTITY/i.test(xml))
    throw new Error('UNSAFE_XML_RESPONSE');
  if (XMLValidator.validate(xml) !== true) throw new Error('INVALID_MYDATA_XML');
  const parsed = obj(xmlParser.parse(xml));
  const roots = Object.keys(parsed);
  const root = roots[0];
  if (roots.length !== 1 || root.startsWith('#') || Array.isArray(parsed[root]))
    throw new Error('INVALID_MYDATA_XML');
  return { root, value: parsed[root] };
}

export function parseMydataXml(xml: string): MydataPage {
  const { root, value } = parseMydataDocument(xml);
  if (root !== 'RequestedDoc') throw new Error('UNEXPECTED_MYDATA_SCHEMA');
  return parseRequestedDoc(value);
}

export function parseRequestedDoc(value: unknown): MydataPage {
  const root = container(value);
  if (Object.keys(root).some(key => !requestedDocMembers.has(key)))
    throw new Error('UNEXPECTED_MYDATA_SCHEMA');
  const invoicesRaw = list(docItems(root.invoicesDoc, 'invoice'));
  const seen = new Map<string, MydataInvoice>();
  let identical = 0, conflicting = 0;
  const invoices: MydataInvoice[] = [];
  let unreadableCredits = 0;
  const fieldIssues: FieldIssues = {};
  let unreadableInvoices = 0;
  for (const raw of invoicesRaw) {
    const invoice = parseInvoice(raw, fieldIssues);
    if (!invoice) {
      unreadableInvoices++;
      const type = text(obj(obj(raw).invoiceHeader).invoiceType);
      if (!type || type === '5.1') unreadableCredits++;
      continue;
    }
    const previous = seen.get(invoice.mark);
    if (previous) {
      // Only a repeat of the same normalized CITY record is harmless.
      if (JSON.stringify(previous) === JSON.stringify(invoice)) identical++;
      else conflicting++;
      continue;
    }
    seen.set(invoice.mark, invoice);
    invoices.push(invoice);
  }
  const cancellations:MydataCancellation[] = [];
  for (const raw of list(docItems(root.cancelledInvoicesDoc, 'cancelledInvoice'))) {
    const event=obj(raw);
    const original=mark(event.invoiceMark), cancellation=mark(event.cancellationMark);
    if (!original || !cancellation) throw new Error('INVALID_MYDATA_CANCELLATION');
    cancellations.push({invoice_mark:original,cancellation_mark:cancellation});
  }
  const token = container(root.continuationToken);
  const pk=text(token.nextPartitionKey), rk=text(token.nextRowKey);
  if (root.continuationToken !== undefined && (!pk || !rk))
    throw new Error('INVALID_MYDATA_PAGINATION');
  if (pk && (pk.length > 120 || rk.length > 120)) throw new Error('INVALID_MYDATA_PAGINATION');
  return {
    invoices,cancellations,
    continuation:pk && rk?{nextPartitionKey:pk,nextRowKey:rk}:null,
    total_invoice_elements:invoicesRaw.length,
    skipped_invoice_elements:invoicesRaw.length-invoices.length,
    unreadable_credit_elements:unreadableCredits,
    unreadable_invoice_elements:unreadableInvoices,
    field_issues:fieldIssues,
    identical_invoice_elements:identical,
    conflicting_invoice_elements:conflicting
  };
}

function container(value: unknown): Node {
  if (value === undefined || value === '') return {};
  if (!isObj(value)) throw new Error('UNEXPECTED_MYDATA_SCHEMA');
  return value;
}

function docItems(value: unknown, element: string): unknown {
  const doc = container(value);
  if (Object.keys(doc).some(key => key !== element)) throw new Error('UNEXPECTED_MYDATA_SCHEMA');
  return doc[element];
}


import 'server-only';
import { XMLParser, XMLValidator } from 'fast-xml-parser';

const AADE_URL = 'https://mydatapi.aade.gr/myDATA/RequestTransmittedDocs';
const MAX_BYTES = 8 * 1024 * 1024;

type Node = Record<string, unknown>;
export type MydataInvoice = {
  mark: string; uid: string | null;
  issuer_vat: string; counterpart_vat: string | null;
  counterpart_name: string | null; issue_date: string;
  invoice_type: string; series: string | null; serial: string | null;
  net: string; vat: string; gross: string;
  cancelled_by_mark: string | null;
};
export type MydataCancellation = { invoice_mark: string; cancellation_mark: string };
export type MydataPage = {
  invoices: MydataInvoice[]; cancellations: MydataCancellation[];
  continuation: { nextPartitionKey: string; nextRowKey: string } | null;
  total_invoice_elements: number; skipped_invoice_elements: number;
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
  return /^[0-9]{1,20}$/.test(value) ? value : null;
}
function money(input: unknown): string | null {
  const value = text(input);
  if (!/^-?[0-9]{1,13}(?:\.[0-9]{1,2})?$/.test(value)) return null;
  return value;
}
function parseInvoice(input: unknown): MydataInvoice | null {
  const item = obj(input);
  const issuer = obj(item.issuer);
  const counterpart = obj(item.counterpart);
  const header = obj(item.invoiceHeader);
  const summary = obj(item.invoiceSummary);
  const invoiceMark = mark(item.mark);
  const issuerVat = text(issuer.vatNumber);
  const issueDate = text(header.issueDate);
  const type = text(header.invoiceType);
  const net = money(summary.totalNetValue);
  const vat = money(summary.totalVatAmount);
  const gross = money(summary.totalGrossValue);
  if (!invoiceMark || !/^[0-9]{9}$/.test(issuerVat) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(issueDate) ||
      !type || type.length > 12 || !net || !vat || !gross) return null;
  const partyVat = text(counterpart.vatNumber);
  const partyName = text(counterpart.name);
  return {
    mark:invoiceMark, uid:text(item.uid) || null, issuer_vat:issuerVat,
    counterpart_vat:/^[0-9]{9}$/.test(partyVat) ? partyVat : null,
    counterpart_name:partyName && partyName.length <= 200 ? partyName : null,
    issue_date:issueDate, invoice_type:type,
    series:text(header.series).slice(0,50) || null,
    serial:text(header.aa).slice(0,50) || null,
    net,vat,gross, cancelled_by_mark:mark(item.cancelledByMark)
  };
}

export function parseMydataXml(xml: string): MydataPage {
  if (!xml || xml.length > MAX_BYTES || /<!DOCTYPE|<!ENTITY/i.test(xml))
    throw new Error('UNSAFE_XML_RESPONSE');
  const valid = XMLValidator.validate(xml);
  if (valid !== true) throw new Error('INVALID_MYDATA_XML');
  const parser = new XMLParser({
    ignoreAttributes:true,
    removeNSPrefix:true,
    parseTagValue:false, parseAttributeValue:false,
    processEntities:false,
    trimValues:true
  });
  const doc = parser.parse(xml) as unknown;
  const root = obj(obj(doc).RequestedDoc);
  if (!Object.keys(root).length) throw new Error('UNEXPECTED_MYDATA_SCHEMA');
  const invoicesRaw = list(obj(root.invoicesDoc).invoice);
  const invoices = invoicesRaw.map(parseInvoice).filter((x):x is MydataInvoice=>x!==null);
  const cancellations:MydataCancellation[] = [];
  for (const raw of list(obj(root.cancelledInvoicesDoc).cancelledInvoice)) {
    const event=obj(raw);
    const original=mark(event.invoiceMark), cancellation=mark(event.cancellationMark);
    if (original && cancellation) cancellations.push({invoice_mark:original,cancellation_mark:cancellation});
  }
  const token=obj(root.continuationToken);
  const pk=text(token.nextPartitionKey), rk=text(token.nextRowKey);
  if ((pk && !rk) || (rk && !pk)) throw new Error('INVALID_MYDATA_PAGINATION');
  if (pk && (pk.length > 120 || rk.length > 120)) throw new Error('INVALID_MYDATA_PAGINATION');
  return {
    invoices,cancellations,
    continuation:pk && rk?{nextPartitionKey:pk,nextRowKey:rk}:null,
    total_invoice_elements:invoicesRaw.length,
    skipped_invoice_elements:invoicesRaw.length-invoices.length
  };
}

function credentials(): {user:string;key:string} {
  const user=process.env.CITY_MYDATA_API_USERNAME || '';
  const key=process.env.CITY_MYDATA_SUBSCRIPTION_KEY || '';
  if (!user || !key || /[\r\n]/.test(user + key) || user.length > 180 || key.length > 512)
    throw new Error('MYDATA_CREDENTIALS_NOT_CONFIGURED');
  return {user,key};
}

export async function fetchMydataPage(args:{
  mark:string; dateFrom?:string; dateTo?:string;
  continuation?:{nextPartitionKey:string;nextRowKey:string}
}):Promise<MydataPage> {
  const marker=mark(args.mark);
  if (!marker) throw new Error('INVALID_MARK');
  const {user,key}=credentials();
  const url = new URL(AADE_URL);
  url.searchParams.set('mark',marker);
  for (const name of ['dateFrom','dateTo'] as const) {
    const value=args[name];
    if (value) {
      if (!/^\d{2}\/\d{2}\/\d{4}$/.test(value))
        throw new Error('INVALID_DATE');
      url.searchParams.set(name,value);
    }
  }
  if (args.continuation) {
    url.searchParams.set('nextPartitionKey',args.continuation.nextPartitionKey);
    url.searchParams.set('nextRowKey',args.continuation.nextRowKey);
  }
  // Security invariant: only this fixed official GET endpoint is ever used.
  // Never send POST/PUT/PATCH/DELETE to AADE. Redirects are prohibited.
  const response=await fetch(url,{
    method:'GET',redirect:'error',cache:'no-store',
    headers:{'aade-user-id':user,'ocp-apim-subscription-key':key,'Accept':'application/xml'},
    signal:AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error('MYDATA_READ_UNAVAILABLE');
  if (Number(response.headers.get('content-length') || 0)>MAX_BYTES)
    throw new Error('MYDATA_RESPONSE_TOO_LARGE');
  if (!response.body) throw new Error('MYDATA_EMPTY_RESPONSE');
  const reader=response.body.getReader();
  const chunks:Uint8Array[]=[];let total=0;
  try {
    while (true) {
      const {done,value}=await reader.read();
      if (done) break;
      total+=value.byteLength;
      if (total>MAX_BYTES) throw new Error('MYDATA_RESPONSE_TOO_LARGE');
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const out=new Uint8Array(total);let offset=0;
  for (const chunk of chunks) {out.set(chunk,offset);offset+=chunk.length;}
  return parseMydataXml(new TextDecoder('utf-8',{fatal:true}).decode(out));
}

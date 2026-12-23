import 'server-only';
import { MAX_MYDATA_XML_BYTES, type MydataPage } from '@/lib/mydata-parser';
import type { MydataCredentials } from '@/lib/city-settings-crypto';
import { MydataReadError, categorizeHttpStatus } from '@/lib/mydata-read-errors';
import { parseMydataResponse } from '@/lib/mydata-response-inspection';

import { createMydataQueue, retryDelay } from '@/lib/mydata-read-queue';

const shared = globalThis as typeof globalThis & { cityMydataQueue?: ReturnType<typeof createMydataQueue> };
const enqueue = shared.cityMydataQueue ??= createMydataQueue();

const AADE_URLS = {
  transmitted: 'https://mydatapi.aade.gr/myDATA/RequestTransmittedDocs',
  received: 'https://mydatapi.aade.gr/myDATA/RequestDocs',
};
const compatibleContentTypes = new Set(['', 'text/plain', 'application/octet-stream']);

function mark(input: string): string | null {
  return /^[0-9]{1,20}$/.test(input) ? input : null;
}

function transportError(error: unknown, status: number | null = null): MydataReadError {
  const name = error instanceof Error ? error.name : '';
  return new MydataReadError(name === 'TimeoutError' || name === 'AbortError'
    ? 'AADE_TIMEOUT' : 'AADE_NETWORK_UNAVAILABLE', status);
}

export async function fetchMydataPage(args:{
  organization:string; mark:string; dateFrom?:string; dateTo?:string; invoiceType?:'5.1'; deadline?:number;
  source?:keyof typeof AADE_URLS;
  counterpartVat?:string;
  continuation?:{nextPartitionKey:string;nextRowKey:string}
}, credentials:MydataCredentials):Promise<MydataPage> {
  const marker=mark(args.mark);
  if (!marker) throw new Error('INVALID_MARK');
  const {username:user,subscriptionKey:key}=credentials;
  if (!user || !key || /[\r\n]/.test(user + key)) throw new Error('INVALID_MYDATA_CREDENTIALS');
  const url = new URL(AADE_URLS[args.source ?? 'transmitted']);
  url.searchParams.set('mark',marker);
  for (const name of ['dateFrom','dateTo'] as const) {
    const value=args[name];
    if (value) {
      if (!/^\d{2}\/\d{2}\/\d{4}$/.test(value))
        throw new Error('INVALID_DATE');
      url.searchParams.set(name,value);
    }
  }
  if (args.counterpartVat) {
    if (!/^[A-Z0-9]{2,32}$/.test(args.counterpartVat)) throw new Error('INVALID_COUNTERPART_VAT');
    url.searchParams.set('counterVatNumber',args.counterpartVat);
  }
  if (args.invoiceType === '5.1') url.searchParams.set('invType',args.invoiceType);
  if (args.continuation) {
    url.searchParams.set('nextPartitionKey',args.continuation.nextPartitionKey);
    url.searchParams.set('nextRowKey',args.continuation.nextRowKey);
  }
  const deadline = args.deadline ?? Date.now() + 35_000;
  return enqueue({
    organization:args.organization, user, key, url:url.href, deadline, firstPage:!args.continuation,
  }, onLimit => requestPage(url,user,key,deadline,onLimit));
}

async function requestPage(url:URL,user:string,key:string,deadline:number,onLimit:(header:string|null)=>void) {
  // Only the fixed official read endpoints may be used.
  // Never send POST/PUT/PATCH/DELETE to AADE. Redirects are prohibited.
  let response:Response;
  try {
    response=await fetch(url,{
      method:'GET',redirect:'error',cache:'no-store',
      headers:{'aade-user-id':user,'ocp-apim-subscription-key':key,'Accept':'application/xml, text/xml;q=0.9'},
      signal:AbortSignal.timeout(Math.max(0, Math.min(15000, deadline-Date.now())))
    });
  } catch (error) {
    // Fetch/Undici errors may carry URLs and other diagnostics; never expose them.
    throw transportError(error);
  }
  if (response.status===204) return {
    invoices:[],cancellations:[],continuation:null,
    total_invoice_elements:0,skipped_invoice_elements:0,unreadable_credit_elements:0,unreadable_invoice_elements:0
  };
  if (!response.ok) {
    const error=categorizeHttpStatus(response.status);
    if (response.status === 429) {
      const header=response.headers.get('Retry-After');
      onLimit(header);
      error.retryAfterMs=retryDelay(header,Date.now());
    }
    void response.body?.cancel().catch(() => {});
    throw error;
  }
  const mediaType = (response.headers.get('content-type') ?? '').split(';', 1)[0].trim().toLowerCase();
  const isXml = mediaType === 'application/xml' || mediaType === 'text/xml' || mediaType.endsWith('+xml');
  if (!isXml && !compatibleContentTypes.has(mediaType)) {
    void response.body?.cancel().catch(() => {});
    throw new MydataReadError('AADE_NON_XML_RESPONSE', response.status);
  }
  if (Number(response.headers.get('content-length')) > MAX_MYDATA_XML_BYTES) {
    void response.body?.cancel().catch(() => {});
    throw new MydataReadError('AADE_UNEXPECTED_RESPONSE', response.status);
  }
  if (!response.body) throw new MydataReadError('AADE_NON_XML_RESPONSE', response.status);
  const reader=response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let total = 0;
  let xml = '';
  let complete = false;
  try {
    for (;;) {
      const { done, value } = await reader.read().catch(error => {
        throw transportError(error, response.status);
      });
      if (done) {
        complete = true;
        xml += decoder.decode();
        break;
      }
      total += value.byteLength;
      if (total > MAX_MYDATA_XML_BYTES)
        throw new MydataReadError('AADE_UNEXPECTED_RESPONSE', response.status);
      xml += decoder.decode(value, { stream: true });
    }
  } catch (error) {
    if (error instanceof MydataReadError) throw error;
    throw new MydataReadError('AADE_NON_XML_RESPONSE', response.status);
  } finally {
    if (!complete) void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  return parseMydataResponse(xml, response.status);
}

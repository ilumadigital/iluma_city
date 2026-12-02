import 'server-only';
import { parseMydataXml, type MydataPage } from '@/lib/mydata-parser';
import type { MydataCredentials } from '@/lib/city-settings-crypto';
import { MydataReadError, categorizeHttpStatus } from '@/lib/mydata-read-errors';
import { inspectMydataResponse } from '@/lib/mydata-response-inspection';

const AADE_URL = 'https://mydatapi.aade.gr/myDATA/RequestTransmittedDocs';
const MAX_BYTES = 8 * 1024 * 1024;

function mark(input: string): string | null {
  return /^[0-9]{1,20}$/.test(input) ? input : null;
}

export async function fetchMydataPage(args:{
  mark:string; dateFrom?:string; dateTo?:string;
  continuation?:{nextPartitionKey:string;nextRowKey:string}
}, credentials:MydataCredentials):Promise<MydataPage> {
  const marker=mark(args.mark);
  if (!marker) throw new Error('INVALID_MARK');
  const {username:user,subscriptionKey:key}=credentials;
  if (!user || !key || /[\r\n]/.test(user + key)) throw new Error('INVALID_MYDATA_CREDENTIALS');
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
  let response:Response;
  try {
    response=await fetch(url,{
    method:'GET',redirect:'error',cache:'no-store',
    headers:{'aade-user-id':user,'ocp-apim-subscription-key':key,'Accept':'application/xml'},
    signal:AbortSignal.timeout(15000)
    });
  } catch (error) {
    // Fetch/Undici errors may carry URLs and other diagnostics; never expose them.
    const name=error instanceof Error ? error.name : '';
    throw new MydataReadError(name==='TimeoutError'||name==='AbortError'
      ? 'AADE_TIMEOUT' : 'AADE_NETWORK_UNAVAILABLE');
  }
  if (response.status===204) return {
    invoices:[],cancellations:[],continuation:null,
    total_invoice_elements:0,skipped_invoice_elements:0
  };
  if (!response.ok) throw categorizeHttpStatus(response.status);
  if (Number(response.headers.get('content-length') || 0)>MAX_BYTES)
    throw new MydataReadError('AADE_UNEXPECTED_RESPONSE');
  if (!response.body) throw new MydataReadError('AADE_UNEXPECTED_RESPONSE');
  const reader=response.body.getReader();
  const chunks:Uint8Array[]=[];let total=0;
  try {
    while (true) {
      const {done,value}=await reader.read();
      if (done) break;
      total+=value.byteLength;
      if (total>MAX_BYTES) throw new MydataReadError('AADE_UNEXPECTED_RESPONSE');
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const out=new Uint8Array(total);let offset=0;
  for (const chunk of chunks) {out.set(chunk,offset);offset+=chunk.length;}
  let xml:string;
  try {
    xml=new TextDecoder('utf-8',{fatal:true}).decode(out);
  } catch {
    throw new MydataReadError('AADE_NON_XML_RESPONSE',response.status);
  }
  try {
    return parseMydataXml(xml);
  } catch {
    // AADE may return a ResponseDoc containing a business error with HTTP 200.
    // Inspect only whitelisted structure and bounded numeric error code.
    const inspection=inspectMydataResponse(xml);
    throw new MydataReadError(inspection.shape,response.status,inspection.aadeErrorCode,inspection.rootElement);
  }
}

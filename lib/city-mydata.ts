import 'server-only';
import { parseMydataXml, type MydataPage } from '@/lib/mydata-parser';

const AADE_URL = 'https://mydatapi.aade.gr/myDATA/RequestTransmittedDocs';
const MAX_BYTES = 8 * 1024 * 1024;

function mark(input: string): string | null {
  return /^[0-9]{1,20}$/.test(input) ? input : null;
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

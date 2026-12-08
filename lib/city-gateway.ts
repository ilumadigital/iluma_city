import 'server-only';

import { createHash, createHmac, randomBytes } from 'node:crypto';
import { CityAccessError } from './city-tenant';

export const cityGatewayOrigin = 'https://gateway.iluma.gr';
export const cityGatewayProvider = 'gateway_staging';

export function gatewayCredentials(value:unknown) {
  if (!value||typeof value!=='object'||Array.isArray(value)) throw new CityAccessError(400,'Συμπλήρωσε το API Key και το API Secret.');
  const raw=value as Record<string,unknown>;
  const apiKey=typeof raw.apiKey==='string'?raw.apiKey.trim():'';
  const apiSecret=typeof raw.apiSecret==='string'?raw.apiSecret.trim():'';
  if (!/^ilg_[a-f0-9]{48}$/.test(apiKey)||!/^([a-f0-9]{2}){16,128}$/.test(apiSecret))
    throw new CityAccessError(400,'Έλεγξε τη μορφή του Gateway API Key και Secret.');
  return {apiKey,apiSecret};
}

type GatewayCredentials = ReturnType<typeof gatewayCredentials>;
export const sandboxCheckoutLimitCents = 10000;

function signedGatewayHeaders(credentials:GatewayCredentials,method:string,path:string,body='') {
  const nonce=randomBytes(16).toString('hex');
  const timestamp=String(Math.floor(Date.now()/1000));
  const digest=createHash('sha256').update(body).digest('hex');
  const signature=createHmac('sha256',credentials.apiSecret)
    .update([method,path,timestamp,nonce,digest].join('\n')).digest('hex');

  return {
    Accept:'application/json','X-Iluma-Key':credentials.apiKey,'X-Iluma-Timestamp':timestamp,
    'X-Iluma-Nonce':nonce,'X-Iluma-Signature':signature
  };
}

export async function verifyGatewayCredentials(credentials:GatewayCredentials,fetchGateway=fetch) {
  const path='/api/v1/payments/by-request-key/city-connection-test-'+randomBytes(16).toString('hex');
  try {
    const response=await fetchGateway(cityGatewayOrigin+path,{
      method:'GET',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(8000),
      headers:signedGatewayHeaders(credentials,'GET',path)
    });
    if (response.status===401||response.status===403) {
      await response.body?.cancel();
      throw new CityAccessError(422,'Το Gateway δεν αποδέχτηκε τα αποθηκευμένα στοιχεία.');
    }
    // This authenticated lookup uses a new, non-payment request key on every test.
    if (response.status===404&&response.headers.get('content-type')?.includes('application/json')) {
      const result=await response.json() as {error?:unknown}|null;
      if (result?.error==='Payment not found') return;
    } else await response.body?.cancel();
    throw new CityAccessError(502,'Το Gateway δεν επέστρεψε το αναμενόμενο αποτέλεσμα ελέγχου.');
  } catch (issue) {
    if (issue instanceof CityAccessError) throw issue;
    throw new CityAccessError(502,'Δεν ολοκληρώθηκε ο έλεγχος σύνδεσης με το Gateway.');
  }
}

function parseCheckoutUrl(value:string) {
  try { return new URL(value); } catch { return null; }
}

export async function startSandboxCheckout(credentials:GatewayCredentials, organizationId:string,
  documentId:string, amountCents:number, fetchGateway=fetch) {
  if (!Number.isInteger(amountCents) || amountCents<1 || amountCents>sandboxCheckoutLimitCents) {
    throw new CityAccessError(422,'Το δοκιμαστικό ποσό πρέπει να είναι από 0,01 € έως 100,00 €.');
  }
  const path='/api/v1/payments/checkout';
  const scope=JSON.stringify([organizationId,documentId]);
  const customer=createHash('sha256').update(scope).digest('hex').slice(0,32);
  const attempt=createHash('sha256').update(JSON.stringify([organizationId,documentId,amountCents])).digest('hex');
  const body=JSON.stringify({
    product_sku:'CITY-SANDBOX',customer_id:'city-sandbox-'+customer,
    name:'ILUMA City Sandbox',email:'sandbox@example.test',currency:'EUR',amount_cents:amountCents
  });
  let response:Response;
  try {
    response=await fetchGateway(cityGatewayOrigin+path,{
      method:'POST',body,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(18000),
      headers:{...signedGatewayHeaders(credentials,'POST',path,body),
        'Content-Type':'application/json','Idempotency-Key':'city-sandbox-'+attempt}
    });
  } catch {
    throw new CityAccessError(502,'Το Gateway δεν απάντησε. Το ίδιο ποσό χρησιμοποιεί την ίδια δοκιμαστική απόπειρα.');
  }
  if (response.status!==201 || !response.headers.get('content-type')?.includes('application/json')) {
    await response.body?.cancel();
    if (response.status===202) {
      throw new CityAccessError(409,'Η απόπειρα υπάρχει στο Gateway και εκκρεμεί επιβεβαίωση checkout.');
    }
    throw new CityAccessError(502,'Το Gateway δεν επέστρεψε δοκιμαστικό checkout ('+response.status+').');
  }

  type SandboxResult = {environment?:unknown;status?:unknown;amount_cents?:unknown;currency?:unknown;checkout_url?:unknown};
  const result=await response.json() as SandboxResult|null;
  const checkoutUrl=typeof result?.checkout_url==='string' ? parseCheckoutUrl(result.checkout_url) : null;
  if (result?.environment!=='staging' || result.status!=='redirect' || result.amount_cents!==amountCents ||
      result.currency!=='EUR' || !checkoutUrl || checkoutUrl.protocol!=='https:' ||
      !checkoutUrl.hostname.endsWith('.nexigroup.com') || checkoutUrl.username || checkoutUrl.password || checkoutUrl.port) {
    throw new CityAccessError(502,'Το Gateway δεν επέστρεψε έγκυρο checkout Nexi Sandbox.');
  }
  return checkoutUrl.href;
}

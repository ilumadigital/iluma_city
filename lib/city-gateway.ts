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

export async function verifyGatewayCredentials(credentials:ReturnType<typeof gatewayCredentials>,fetchGateway=fetch) {
  const nonce=randomBytes(16).toString('hex');
  const timestamp=String(Math.floor(Date.now()/1000));
  const path='/api/v1/payments/by-request-key/city-connection-test-'+nonce;
  const digest=createHash('sha256').update('').digest('hex');
  const signedInput=['GET',path,timestamp,nonce,digest].join('\n');
  const signature=createHmac('sha256',credentials.apiSecret).update(signedInput).digest('hex');
  try {
    const response=await fetchGateway(cityGatewayOrigin+path,{
      method:'GET',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(8000),
      headers:{
        Accept:'application/json','X-Iluma-Key':credentials.apiKey,'X-Iluma-Timestamp':timestamp,
        'X-Iluma-Nonce':nonce,'X-Iluma-Signature':signature
      }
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

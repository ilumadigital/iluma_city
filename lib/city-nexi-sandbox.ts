import 'server-only';

import { createHash, randomUUID } from 'node:crypto';
import { CityAccessError } from './city-tenant';

const nexiApi = 'https://xpaysandbox.nexigroup.com/api/phoenix-0.0/psp/api/v1';
// Public implicit-accounting demo terminal from the XPay Greece test documentation.
const demoTerminalKey = '8372f58a-3e55-45f4-a71b-b08b810757ae';
const sandboxCheckoutHosts = new Set(['xpaysandbox.nexigroup.com', 'stg-ta.nexigroup.com']);
export const nexiSandboxAmountLimitCents = 10000;
export const nexiSandboxNotificationPath = '/api/nexi/city-sandbox/notification';

export function nexiSandboxDocumentId() {
  // Preserve the single saved test proforma selection during the provider switch.
  return process.env.CITY_NEXI_SANDBOX_DOCUMENT_ID ?? process.env.CITY_GATEWAY_SANDBOX_DOCUMENT_ID;
}

export function nexiSandboxOrderId(org:string, documentId:string, cents:number, testAttempt?:string) {
  const scope=['city-nexi-sandbox',org,documentId,cents];
  if (testAttempt) scope.push(testAttempt);
  return 'CT'+createHash('sha256')
    .update(JSON.stringify(scope)).digest('hex').slice(0,24);
}

async function nexiRequest(path:string, method:'GET'|'POST', fetchNexi:typeof fetch, body?:string) {
  try {
    return await fetchNexi(nexiApi+path, {
      method,body,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(8000),
      headers:{
        Accept:'application/json','Content-Type':'application/json',
        'X-Api-Key':demoTerminalKey,'Correlation-Id':randomUUID()
      }
    });
  } catch {
    throw new CityAccessError(502,'Το Nexi Sandbox δεν απάντησε. Δοκίμασε ξανά με το ίδιο ποσό.');
  }
}

export async function startNexiSandboxCheckout(orderId:string, cents:number, fetchNexi=fetch, notify=false) {
  if (!/^CT[a-f0-9]{24}$/.test(orderId) || !Number.isInteger(cents) ||
      cents < 1 || cents > nexiSandboxAmountLimitCents) {
    throw new CityAccessError(422,'Το δοκιμαστικό ποσό πρέπει να είναι από 0,01 € έως 100,00 €.');
  }
  // The caller holds a transaction lock for this order ID. Never POST after an
  // ambiguous lookup, and keep the merchant order reference stable across retries.
  const lookup=await nexiRequest('/orders/'+orderId,'GET',fetchNexi);
  await lookup.body?.cancel();
  if (lookup.ok) {
    throw new CityAccessError(409,'Υπάρχει ήδη δοκιμαστική παραγγελία με αναφορά '+orderId+'.');
  }
  if (lookup.status!==404) {
    throw new CityAccessError(502,'Δεν επιβεβαιώθηκε η κατάσταση της παραγγελίας Nexi ('+lookup.status+').');
  }

  const amount=String(cents);
  const resultPage='https://city.iluma.gr/payments/city-sandbox/result';
  const response=await nexiRequest('/orders/hpp','POST',fetchNexi,JSON.stringify({
    order:{orderId,amount,currency:'EUR'},
    paymentSession:{
      actionType:'PAY',amount,language:'ELL',paymentService:'CARDS',captureType:'IMPLICIT',
      resultUrl:resultPage,cancelUrl:resultPage+'?cancel=1',
      ...(notify ? {notificationUrl:'https://city.iluma.gr'+nexiSandboxNotificationPath} : {})
    }
  }));
  if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) {
    await response.body?.cancel();
    throw new CityAccessError(502,'Η Nexi δεν επέστρεψε δοκιμαστικό checkout ('+response.status+').');
  }
  try {
    const {hostedPage,securityToken} = await response.json() as {hostedPage?:unknown;securityToken?:unknown};
    if (typeof hostedPage==='string') {
      const url=new URL(hostedPage);
      if (url.protocol==='https:' && sandboxCheckoutHosts.has(url.hostname) &&
          !url.username && !url.password && !url.port) {
        return {url:url.href,securityToken:typeof securityToken==='string'?securityToken:null};
      }
    }
  } catch {
    // A provider response is never used as a redirect unless its URL validates.
  }
  throw new CityAccessError(502,'Η Nexi δεν επέστρεψε έγκυρο σύνδεσμο Sandbox.');
}

type NexiOperation = {
  orderId?:string; operationType?:string; operationResult?:string;
  operationCurrency?:string; operationAmount?:string|number; operationId?:string; operationTime?:string;
};

export async function verifyNexiSandboxCapture(orderId:string, cents:number, fetchNexi=fetch) {
  if (!/^CT[a-f0-9]{24}$/.test(orderId) || !Number.isInteger(cents) ||
      cents < 1 || cents > nexiSandboxAmountLimitCents) {
    throw new CityAccessError(422,'Μη έγκυρο δοκιμαστικό ποσό.');
  }
  const response=await nexiRequest('/orders/'+orderId,'GET',fetchNexi);
  if (!response.ok) {
    await response.body?.cancel();
    if (response.status===404) return null;
    throw new CityAccessError(502,'Η κατάσταση είσπραξης δεν είναι διαθέσιμη από τη Nexi.');
  }
  const result=await response.json() as {orderStatus?:{
    order?:{orderId?:string; amount?:string|number; currency?:string};
    capturedAmount?:string|number; authorizedAmount?:string|number;
    lastOperationType?:string; lastOperationTime?:string;
  }; operations?:NexiOperation[]}|null;
  const state=result?.orderStatus;
  if (state?.order?.orderId!==orderId || state.order.currency!=='EUR' ||
      String(state.order.amount)!==String(cents) || String(state.capturedAmount)!==String(cents) ||
      !Array.isArray(result?.operations) || ['REFUND','CANCEL','VOID'].includes(state.lastOperationType??'')) return null;

  const operation=result.operations.find(op=>{
    if (!op || (op.orderId!==undefined && op.orderId!==orderId) ||
        (op.operationCurrency!==undefined && op.operationCurrency!=='EUR') ||
        String(op.operationAmount)!==String(cents)) return false;
    return (op.operationType==='CAPTURE' && ['EXECUTED','AUTHORIZED'].includes(op.operationResult??'')) ||
      (op.operationType==='AUTHORIZATION' && op.operationResult==='EXECUTED' &&
        state.lastOperationType==='AUTHORIZATION' && String(state.authorizedAmount)===String(cents));
  });
  const operationId=operation?.operationId;
  const time=Date.parse(operation?.operationTime??state.lastOperationTime??'');
  if (typeof operationId!=='string' || !/^[a-zA-Z0-9._:-]{1,80}$/.test(operationId) ||
      !Number.isFinite(time)) return null;
  return {operationId, capturedAt:new Date(time).toISOString()};
}

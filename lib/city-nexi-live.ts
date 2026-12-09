import 'server-only';
import { randomUUID } from 'node:crypto';
import { paymentPortalConfig } from './city-payment-links';
import { CityAccessError } from './city-tenant';

const api = 'https://xpay.nexigroup.com/api/phoenix-0.0/psp/api/v1';
export const nexiLiveMaxCents = BigInt(999999999);
export const nexiNotificationPath = '/api/nexi/notification';
export const nexiResultPath = '/pay/nexi-result';

export function nexiLiveConfig() {
  const portal = paymentPortalConfig();
  const apiKey = process.env.CITY_NEXI_LIVE_API_KEY;
  const checkoutHost = process.env.CITY_NEXI_LIVE_CHECKOUT_HOST;
  if (process.env.CITY_CRM_ENABLED !== 'true' || portal?.origin.origin !== 'https://city.iluma.gr' ||
      !apiKey || !/^[!-~]{16,512}$/.test(apiKey) || !checkoutHost ||
      !/^[a-z0-9-]+\.nexigroup\.com$/.test(checkoutHost) ||
      /^(?:stg-|.*sandbox|test)/.test(checkoutHost)) return null;
  return { ...portal, apiKey, checkoutHost };
}

export type NexiLiveConfig = NonNullable<ReturnType<typeof nexiLiveConfig>>;

export function nexiCheckoutConfig() {
  if (process.env.CITY_NEXI_LIVE_CHECKOUT_ENABLED!=='true') return null;
  const config=nexiLiveConfig();
  const documentId=process.env.CITY_NEXI_LIVE_CHECKOUT_DOCUMENT_ID;
  if (!config || (documentId!==undefined &&
      !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(documentId))) return null;
  return {...config,documentId:documentId?.toLowerCase()};
}

export type NexiCheckoutConfig = NonNullable<ReturnType<typeof nexiCheckoutConfig>>;

export function nexiCheckoutIncludes(config:NexiCheckoutConfig,documentId:string) {
  return config.documentId===undefined || config.documentId===documentId;
}

export const nexiLiveOrder = /^CL[a-f0-9]{24}$/;
export const nexiToken = (value:unknown): value is string =>
  typeof value === 'string' && /^[!-~]{1,2048}$/.test(value);

async function nexiRequest(config:NexiLiveConfig,path:string,fetchNexi:typeof fetch,body?:string) {
  try {
    return await fetchNexi(api+path,{
      method:body ? 'POST' : 'GET',body,redirect:'error',cache:'no-store',
      signal:AbortSignal.timeout(8000),headers:{
        Accept:'application/json','Content-Type':'application/json',
        'X-Api-Key':config.apiKey,'Correlation-Id':randomUUID()
      }
    });
  } catch {
    throw new CityAccessError(502,'Η Nexi δεν απάντησε. Δοκιμάστε ξανά σε λίγο.');
  }
}

function providerError() {
  return new CityAccessError(502,'Η Nexi δεν επέστρεψε έγκυρα στοιχεία πληρωμής.');
}

export function trustedCheckoutUrl(config:NexiLiveConfig,value:unknown) {
  if (typeof value !== 'string') throw providerError();
  let url:URL;
  try { url = new URL(value); } catch { throw providerError(); }
  if (url.protocol !== 'https:' || url.hostname !== config.checkoutHost || url.port ||
      url.username || url.password) throw providerError();
  return url.href;
}

type Operation = {
  orderId?:string; operationType?:string; operationResult?:string;
  operationCurrency?:string; operationAmount?:string|number; operationId?:string; operationTime?:string;
};
type Order = {
  orderStatus?:{
    order?:{orderId?:string; amount?:string|number; currency?:string};
    capturedAmount?:string|number; authorizedAmount?:string|number;
    lastOperationType?:string; lastOperationTime?:string;
  };
  operations?:Operation[];
};

async function readJson<T>(response:Response):Promise<T> {
  if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) {
    await response.body?.cancel();
    throw providerError();
  }
  try { return await response.json() as T; } catch { throw providerError(); }
}

export async function lookupNexiOrder(config:NexiLiveConfig,orderId:string,fetchNexi=fetch) {
  if (!nexiLiveOrder.test(orderId)) throw providerError();
  const response = await nexiRequest(config,'/orders/'+orderId,fetchNexi);
  if (response.status === 404) {
    await response.body?.cancel();
    return null;
  }
  const order = await readJson<Order>(response);
  if (order?.orderStatus?.order?.orderId !== orderId) throw providerError();
  return order;
}

export async function openNexiCheckout(config:NexiLiveConfig,orderId:string,amount:string,fetchNexi=fetch) {
  const existing = await lookupNexiOrder(config,orderId,fetchNexi);
  if (existing) throw new CityAccessError(409,'Υπάρχει ήδη προσπάθεια πληρωμής. Ελέγξτε την κατάσταση του αιτήματος.');
  const result = config.origin.origin+nexiResultPath+'?ref='+orderId;
  const response = await nexiRequest(config,'/orders/hpp',fetchNexi,JSON.stringify({
    order:{orderId,amount,currency:'EUR'},
    paymentSession:{
      actionType:'PAY',amount,language:'ELL',paymentService:'CARDS',captureType:'IMPLICIT',
      resultUrl:result,cancelUrl:result,notificationUrl:config.origin.origin+nexiNotificationPath
    }
  }));
  const checkout = await readJson<{hostedPage?:unknown;securityToken?:unknown}>(response);
  if (!nexiToken(checkout?.securityToken)) throw providerError();
  return {url:trustedCheckoutUrl(config,checkout.hostedPage),token:checkout.securityToken};
}

export function confirmedNexiCapture(result:Order,orderId:string,amount:string) {
  const state=result.orderStatus;
  if (state?.order?.orderId !== orderId || state.order.currency !== 'EUR' ||
      String(state.order.amount) !== amount || String(state.capturedAmount) !== amount ||
      !Array.isArray(result.operations) || ['REFUND','CANCEL','VOID'].includes(state.lastOperationType??'')) return null;
  const operation=result.operations.find(op=>{
    if (!op || (op.orderId!==undefined && op.orderId!==orderId) || op.operationCurrency!=='EUR' ||
        String(op.operationAmount)!==amount) return false;
    return (op.operationType==='CAPTURE' && ['EXECUTED','AUTHORIZED'].includes(op.operationResult??'')) ||
      (op.operationType==='AUTHORIZATION' && op.operationResult==='EXECUTED' &&
        state.lastOperationType==='AUTHORIZATION' && String(state.authorizedAmount)===amount);
  });
  const operationId=operation?.operationId;
  const time=Date.parse(operation?.operationTime??state.lastOperationTime??'');
  if (typeof operationId !== 'string' || !/^[a-zA-Z0-9._:-]{1,80}$/.test(operationId) ||
      !Number.isFinite(time)) return null;
  return {operationId,capturedAt:new Date(time)};
}

export function canceledNexiOrder(result:Order,orderId:string,amount:string) {
  const state=result.orderStatus;
  return state?.order?.orderId===orderId && state.order.currency==='EUR' &&
    String(state.order.amount)===amount && String(state.capturedAmount)==='0' &&
    String(state.authorizedAmount)==='0' &&
    Array.isArray(result.operations) && result.operations.some(operation=>
      operation?.orderId===orderId && operation.operationResult==='CANCELED');
}

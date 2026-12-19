import { lockPaymentChoice } from './city-payment-links';
import 'server-only';
import { createHash, timingSafeEqual } from 'node:crypto';
import type { PoolClient } from 'pg';
import { applyFinancialAction } from './city-financial-db';
import {
  canceledNexiOrder, confirmedNexiCapture, lookupNexiOrder, nexiCheckoutIncludes, nexiLiveMaxCents,
  nexiToken, openNexiCheckout, trustedCheckoutUrl, type NexiCheckoutConfig, type NexiLiveConfig
} from './city-nexi-live';
import { readPublicRequest } from './city-payment-links';
import { CityAccessError, withCityTenant } from './city-tenant';

type Attempt = {
  order_id:string; request_id:string; amount_cents:string; checkout_url:string|null;
  token_hash:Buffer|null; closed_at:Date|null; operation_id:string|null;
  ledger_key:string;
};
const tokenDigest=(token:string)=>createHash('sha256').update(token).digest();

export async function beginNexiPayment(config:NexiCheckoutConfig,nonce:string,submission:string,cents:bigint) {
  if (!/^[a-f0-9]{32}$/.test(submission) || cents<1 || cents>nexiLiveMaxCents)
    throw new CityAccessError(422,'Ελέγξτε το ποσό πληρωμής.');
  const amount=String(cents);
  const orderId=await withCityTenant(config.actor,config.org,'finance',async(db,org)=>{
    const request=await readPublicRequest(db,org,nonce);
    if (!request || request.kind!=='proforma' || request.snapshot.currency!=='EUR' ||
        !nexiCheckoutIncludes(config,request.id))
      throw new CityAccessError(404,'Το αίτημα δεν είναι διαθέσιμο.');
    const orderId='CL'+createHash('sha256').update(JSON.stringify([org,request.requestId,submission])).digest('hex').slice(0,24);
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[org+':financial:client:'+request.clientId]);
    if ((await lockPaymentChoice(db,org,request.requestId)).bank)
      throw new CityAccessError(409,'Εκκρεμεί έλεγχος του καταθετηρίου σας. Περιμένετε την επιβεβαίωση πριν ξεκινήσετε πληρωμή με κάρτα.');
    const active=await readPublicRequest(db,org,nonce);
    if (!active || BigInt(active.snapshot.amountCents)<=BigInt(active.paidCents))
      throw new CityAccessError(409,'Το αίτημα έχει εξοφληθεί ή έχει λήξει.');
    if (cents!==BigInt(active.snapshot.amountCents)-BigInt(active.paidCents))
      throw new CityAccessError(409,'Το ποσό πρέπει να ισούται με το τρέχον πληρωτέο υπόλοιπο.');
    const {rows:[attempt]}=await db.query<Attempt>(`
      SELECT *,amount_cents::text AS amount_cents FROM city_crm.nexi_live_attempts
      WHERE organization_id=$1 AND request_id=$2 AND (order_id=$3 OR closed_at IS NULL)
      ORDER BY (order_id=$3) DESC LIMIT 1
    `,[org,request.requestId,orderId]);
    if (attempt) {
      if (attempt.closed_at || attempt.order_id!==orderId || attempt.amount_cents!==amount)
        throw new CityAccessError(409,'Υπάρχει προηγούμενη προσπάθεια πληρωμής. Ελέγξτε την κατάστασή της.');
      return orderId;
    }
    await db.query(`
      INSERT INTO city_crm.nexi_live_attempts (organization_id,order_id,request_id,amount_cents,checkout_nonce)
      VALUES ($1,$2,$3,$4,$5)
    `,[org,orderId,request.requestId,amount,submission]);
    return orderId;
  });

  // Keep the reservation through ambiguous API failures. Retrying the same
  // confirmation can only reuse the original merchant order reference.
  return withCityTenant(config.actor,config.org,'finance',async(db,org)=>{
    const attempt=await lockAttempt(db,org,orderId);
    if (!attempt || attempt.closed_at) throw new CityAccessError(409,'Η προσπάθεια έχει ήδη ολοκληρωθεί.');
    const active=await readPublicRequest(db,org,nonce);
    if(!active || active.requestId!==attempt.request_id || attempt.amount_cents!==amount ||
        BigInt(active.snapshot.amountCents)-BigInt(active.paidCents)!==cents)
      throw new CityAccessError(409,'Το αίτημα ή το υπόλοιπο έχει αλλάξει. Ελέγξτε την κατάσταση της πληρωμής.');
    if (attempt.checkout_url) return trustedCheckoutUrl(config,attempt.checkout_url);
    const checkout=await openNexiCheckout(config,orderId,amount);
    await db.query(`
      UPDATE city_crm.nexi_live_attempts SET checkout_url=$3,token_hash=$4
      WHERE organization_id=$1 AND order_id=$2
    `,[org,orderId,checkout.url,tokenDigest(checkout.token)]);
    return checkout.url;
  });
}

async function lockAttempt(db:PoolClient,org:string,orderId:string) {
  const {rows:[attempt]}=await db.query<Attempt>(`
    SELECT *,amount_cents::text AS amount_cents FROM city_crm.nexi_live_attempts WHERE organization_id=$1 AND order_id=$2 FOR UPDATE
  `,[org,orderId]);
  return attempt;
}

export async function reconcileNexiPayment(config:NexiLiveConfig,orderId:string,notification?:{token:unknown}) {
  return withCityTenant(config.actor,config.org,'finance',(db,org)=>
    settleNexiPayment(db,org,config.actor,orderId,()=>lookupNexiOrder(config,orderId),notification));
}

export async function settleNexiPayment(db:PoolClient,org:string,actor:string,orderId:string,
  lookup:()=>ReturnType<typeof lookupNexiOrder>,notification?:{token:unknown}) {
  const attempt=await lockAttempt(db,org,orderId);
  if (!attempt || (notification && (!attempt.token_hash || !nexiToken(notification.token) ||
      !timingSafeEqual(attempt.token_hash,tokenDigest(notification.token))))) return 'unknown';
  if (attempt.operation_id) return 'received';
  if (attempt.closed_at && !notification) return 'canceled';
  const result=await lookup();
  const capture=result && confirmedNexiCapture(result,orderId,attempt.amount_cents);
  if (!capture) {
    if (result && canceledNexiOrder(result,orderId,attempt.amount_cents)) {
      await db.query(`
        UPDATE city_crm.nexi_live_attempts SET closed_at=now(),checkout_url=NULL
        WHERE organization_id=$1 AND order_id=$2
      `,[org,orderId]);
      return 'canceled';
    }
    await db.query(`
      UPDATE city_crm.nexi_live_attempts SET next_check_at=now()+interval '10 minutes'
      WHERE organization_id=$1 AND order_id=$2
    `,[org,orderId]);
    return 'pending';
  }

  const {rows:[target]}=await db.query<{client_id:string;receivable_id:string}>(`
    SELECT r.client_id,r.id AS receivable_id FROM city_crm.financial_payment_requests rq
    JOIN city_crm.financial_receivables r ON r.organization_id=rq.organization_id AND r.id=rq.receivable_id
    WHERE rq.organization_id=$1 AND rq.id=$2 AND r.currency='EUR'
  `,[org,attempt.request_id]);
  if (!target) throw new CityAccessError(409,'Δεν βρέθηκε η δόση για την είσπραξη Nexi.');
  const receivedOn=new Intl.DateTimeFormat('sv-SE',{
    year:'numeric',month:'2-digit',day:'2-digit',timeZone:'Europe/Athens'
  }).format(capture.capturedAt);
  await db.query(`
    UPDATE city_crm.nexi_live_attempts SET closed_at=now(),operation_id=$3,checkout_url=NULL
    WHERE organization_id=$1 AND order_id=$2
  `,[org,orderId,capture.operationId]);
  await applyFinancialAction(db,org,actor,attempt.ledger_key,{
    action:'collect',clientId:target.client_id,receivableId:target.receivable_id,
    method:'other',currency:'EUR',amountCents:attempt.amount_cents,receivedOn,
    reference:'Nexi '+orderId+' / '+capture.operationId,notes:'',sendReceipt:true
  });
  return 'received';
}

export async function dueNexiOrder(config:NexiLiveConfig) {
  return withCityTenant(config.actor,config.org,'finance',async(db,org)=>{
    const {rows:[next]}=await db.query<{order_id:string}>(`
      WITH due AS (
        SELECT order_id FROM city_crm.nexi_live_attempts
        WHERE organization_id=$1 AND closed_at IS NULL AND next_check_at<=now()
        ORDER BY next_check_at,order_id LIMIT 1 FOR UPDATE SKIP LOCKED
      )
      UPDATE city_crm.nexi_live_attempts a SET next_check_at=now()+interval '10 minutes'
      FROM due WHERE a.organization_id=$1 AND a.order_id=due.order_id RETURNING a.order_id
    `,[org]);
    return next?.order_id;
  });
}

export async function readNexiPaymentStatus(config:NexiLiveConfig,orderId:string) {
  return withCityTenant(config.actor,config.org,'finance',async(db,org)=>{
    const {rows:[attempt]}=await db.query<Pick<Attempt,'closed_at'|'operation_id'>>(`
      SELECT operation_id,closed_at FROM city_crm.nexi_live_attempts
      WHERE organization_id=$1 AND order_id=$2
    `,[org,orderId]);
    if (!attempt) return 'unknown';
    if (attempt.operation_id) return 'received';
    return attempt.closed_at ? 'canceled' : 'pending';
  });
}

import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { PoolClient } from 'pg';
import { cityStagingMailpitEnabled, stagingOrigin } from './city-staging-preview';
import type { FinancialDocument } from './city-financial-documents';

export function paymentPortalConfig() {
  const org = process.env.CITY_FINANCIAL_AUTOMATION_ORG;
  const actor = process.env.CITY_FINANCIAL_AUTOMATION_ACTOR;
  const key = process.env.CITY_PAYMENT_LINK_KEY;
  const url = process.env.CITY_PAYMENT_PORTAL_ORIGIN;
  if (!org || !actor || !key || !/^[a-f0-9]{64}$/i.test(key) || !url) return null;
  try {
    const origin = new URL(url);
    if (origin.origin!==url) return null;
    if (origin.protocol!=='https:' && !(url===stagingOrigin && cityStagingMailpitEnabled())) return null;
    return { org,actor,key:Buffer.from(key,'hex'),origin };
  } catch {
    return null;
  }
}

function signature(nonce:string,org:string,key:Buffer) {
  return createHmac('sha256',key).update('ILUMA City payment link/v1\0'+org+'\0'+nonce).digest();
}

export function linkUrl(nonce: string, org: string) {
  const config = paymentPortalConfig();
  if (!config || config.org!==org) return null;
  return config.origin.origin+'/pay/'+nonce.replaceAll('-','')+'.'+signature(nonce,org,config.key).toString('base64url');
}

export function verifyPaymentLink(token: string, config: NonNullable<ReturnType<typeof paymentPortalConfig>>) {
  const match = /^([a-f0-9]{8})([a-f0-9]{4})([a-f0-9]{4})([a-f0-9]{4})([a-f0-9]{12})\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!match) return null;
  const nonce = match.slice(1,6).join('-');
  const proof = Buffer.from(match[6],'base64url');
  if (proof.toString('base64url')!==match[6] || !timingSafeEqual(proof,signature(nonce,config.org,config.key))) return null;
  return nonce;
}

export type PaymentRequestView = Omit<FinancialDocument,'pdf'> & {requestId:string; clientId:string; paidCents:string};

async function readPaymentRequest(db: PoolClient,org: string,id: string,lookup: 'link'|'document') {
  const match = lookup==='link' ? `EXISTS (
    SELECT 1 FROM city_crm.financial_public_links l
    WHERE l.organization_id=rq.organization_id AND l.request_id=rq.id
      AND l.nonce=$2 AND l.revoked_at IS NULL AND l.expires_at>now()
  )` : 'd.id=$2';
  const {rows:[row]} = await db.query<PaymentRequestView>(`
    SELECT d.id,d.kind,d.number,d.snapshot,rq.id AS "requestId",r.client_id AS "clientId",
      COALESCE((SELECT sum(a.amount_cents) FROM city_crm.financial_allocations a
        WHERE a.organization_id=r.organization_id AND a.receivable_id=r.id AND NOT EXISTS (
          SELECT 1 FROM city_crm.financial_payments x WHERE x.organization_id=a.organization_id AND x.reversed_payment_id=a.payment_id
        )),0)::text AS "paidCents"
    FROM city_crm.financial_payment_requests rq
    JOIN city_crm.financial_receivables r ON r.organization_id=rq.organization_id AND r.id=rq.receivable_id
    JOIN city_crm.financial_documents d ON d.organization_id=rq.organization_id AND d.request_id=rq.id
    WHERE rq.organization_id=$1 AND NOT EXISTS(SELECT 1 FROM city_crm.collection_holds h WHERE h.organization_id=rq.organization_id AND h.request_id=rq.id AND h.restored_at IS NULL) AND ${match}
  `,[org,id]);
  return row??null;
}

export function readPublicRequest(db: PoolClient,org: string,nonce: string) {
  return readPaymentRequest(db,org,nonce,'link');
}

export function readProformaRequest(db: PoolClient,org: string,documentId: string) {
  return readPaymentRequest(db,org,documentId,'document');
}

export const escapeHtml = (value:string) => value.replace(/[&<>"']/g,char=>({
  '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
})[char]!);

// Both payment methods reserve the same request in a tenant transaction.
// Re-read state after acquiring the lock, so a stale browser tab cannot race a submission.
export async function lockPaymentChoice(db:PoolClient,org:string,requestId:string) {
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[org+':payment-choice:'+requestId]);
  return paymentChoice(db,org,requestId);
}
export async function paymentChoice(db:PoolClient,org:string,requestId:string){
  const {rows:[choice]}=await db.query<{bank:boolean;card:boolean}>(`
    SELECT EXISTS (SELECT 1 FROM city_crm.financial_bank_submissions
      WHERE organization_id=$1 AND request_id=$2 AND state='pending') AS bank,
      EXISTS (SELECT 1 FROM city_crm.nexi_live_attempts
      WHERE organization_id=$1 AND request_id=$2 AND closed_at IS NULL) AS card
  `,[org,requestId]);
  return choice;
}

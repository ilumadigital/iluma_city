import 'server-only';

import { createHash, timingSafeEqual } from 'node:crypto';
import type { PoolClient } from 'pg';
import { nexiSandboxDocumentId } from './city-nexi-sandbox';

type Attempt = {document_id:string; amount_cents:number; token_hash:string};

export function nexiSandboxAutomation() {
  const org=process.env.CITY_FINANCIAL_AUTOMATION_ORG;
  const actor=process.env.CITY_FINANCIAL_AUTOMATION_ACTOR;
  const documentId=nexiSandboxDocumentId();
  if (process.env.CITY_NEXI_SANDBOX_WEBHOOK_ENABLED!=='true' || !org || !actor || !documentId) return null;
  return {org,actor,documentId};
}

export function validNexiSandboxToken(token:unknown): token is string {
  return typeof token==='string' && /^[!-~]{1,2048}$/.test(token);
}

function tokenHash(token:string) {
  return createHash('sha256').update(token).digest();
}

export async function registerNexiSandboxAttempt(db:PoolClient,org:string,documentId:string,
  orderId:string,amountCents:number,securityToken:string) {
  await db.query(`
    INSERT INTO city_crm.nexi_sandbox_attempts (organization_id,order_id,document_id,amount_cents,token_hash)
    VALUES ($1,$2,$3,$4,$5)
  `,[org,orderId,documentId,amountCents,tokenHash(securityToken).toString('hex')]);
}

export async function findNexiSandboxAttempt(db:PoolClient,org:string,orderId:string,securityToken:unknown) {
  if (!/^CT[a-f0-9]{24}$/.test(orderId) || !validNexiSandboxToken(securityToken)) return null;
  const {rows:[attempt]}=await db.query<Attempt>(`
    SELECT document_id,amount_cents,token_hash FROM city_crm.nexi_sandbox_attempts
    WHERE organization_id=$1 AND order_id=$2
  `,[org,orderId]);
  if (!attempt || !timingSafeEqual(tokenHash(securityToken),Buffer.from(attempt.token_hash,'hex'))) return null;
  return {documentId:attempt.document_id, amountCents:attempt.amount_cents};
}

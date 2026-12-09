import type { NextRequest } from 'next/server';
import { testPaymentLinkConfig } from '@/lib/city-financial-mail';
import { findNexiSandboxAttempt, nexiSandboxAutomation } from '@/lib/city-nexi-sandbox-notification';
import { deliverNexiSandboxReceipt, prepareNexiSandboxReceipt } from '@/lib/city-nexi-sandbox-receipt';
import { readProformaRequest } from '@/lib/city-payment-links';
import { withCityTenant } from '@/lib/city-tenant';

export const runtime='nodejs';
export const dynamic='force-dynamic';

const reply=(status:number)=>new Response(null,{status,headers:{'Cache-Control':'no-store'}});

export async function POST(request:NextRequest) {
  const automation=nexiSandboxAutomation();
  const mail=testPaymentLinkConfig();
  if (process.env.CITY_CRM_ENABLED!=='true' || !automation || !mail) return reply(404);

  const length=request.headers.get('content-length')??'';
  if (!/^\d{1,5}$/.test(length) || Number(length)<1 || Number(length)>16384 ||
      request.headers.get('content-type')?.split(';',1)[0].trim().toLowerCase()!=='application/json') {
    return reply(400);
  }

  let payload: {operation?:{orderId?:unknown}; securityToken?:unknown}|null;
  try {
    payload=await request.json();
  } catch {
    return reply(400);
  }
  const orderId=payload?.operation?.orderId;
  if (typeof orderId!=='string' || !/^CT[a-f0-9]{24}$/.test(orderId)) return reply(400);

  try {
    const status=await withCityTenant(automation.actor,automation.org,'finance',async (db,org)=>{
      const attempt=await findNexiSandboxAttempt(db,org,orderId,payload?.securityToken);
      if (!attempt || attempt.documentId!==automation.documentId) return 401;
      const proforma=await readProformaRequest(db,org,attempt.documentId);
      if (!proforma || proforma.kind!=='proforma' || proforma.snapshot.currency!=='EUR') return 404;
      return await prepareNexiSandboxReceipt(db,org,proforma,orderId,attempt.amountCents,mail) ? 204 : 202;
    });
    if (status!==204) return reply(status);

    await withCityTenant(automation.actor,automation.org,'finance',(db,org)=>
      deliverNexiSandboxReceipt(db,org,orderId,mail));
    return reply(204);
  } catch {
    return reply(503);
  }
}

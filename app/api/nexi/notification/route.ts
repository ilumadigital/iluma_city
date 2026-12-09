import type { NextRequest } from 'next/server';
import { nexiLiveConfig, nexiLiveOrder } from '@/lib/city-nexi-live';
import { reconcileNexiPayment } from '@/lib/city-nexi-live-payments';

export const runtime='nodejs';
export const dynamic='force-dynamic';
const reply=(status:number)=>new Response(null,{status,headers:{'Cache-Control':'no-store'}});

export async function POST(request:NextRequest) {
  const config=nexiLiveConfig();
  if (!config || request.headers.get('host')!==config.origin.host) return reply(404);
  const length=request.headers.get('content-length')??'';
  if (!/^\d{1,5}$/.test(length) || Number(length)<1 || Number(length)>16384 ||
      request.headers.get('content-type')?.split(';',1)[0].trim().toLowerCase()!=='application/json') return reply(400);

  let payload:{operation?:{orderId?:unknown};securityToken?:unknown}|null;
  try { payload=await request.json(); } catch { return reply(400); }
  const orderId=payload?.operation?.orderId;
  if (typeof orderId!=='string' || !nexiLiveOrder.test(orderId)) return reply(400);
  try {
    const status=await reconcileNexiPayment(config,orderId,{token:payload?.securityToken});
    return reply(status==='unknown'?401:204);
  } catch {
    return reply(503);
  }
}

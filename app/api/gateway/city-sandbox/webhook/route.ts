import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { sandboxCheckoutLimitCents } from '@/lib/city-gateway';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const webhookPath = '/api/gateway/city-sandbox/webhook';

export async function POST(request: NextRequest) {
  const reply = (status: number) => new Response(null, {status, headers: {'Cache-Control': 'no-store'}});
  const secret = process.env.CITY_GATEWAY_SANDBOX_WEBHOOK_SECRET;
  if (!process.env.CITY_GATEWAY_SANDBOX_DOCUMENT_ID || !secret || !/^([a-f0-9]{2}){16,128}$/.test(secret)) {
    return reply(404);
  }

  const timestamp = request.headers.get('x-iluma-timestamp') ?? '';
  const nonce = request.headers.get('x-iluma-nonce') ?? '';
  const signature = request.headers.get('x-iluma-signature') ?? '';
  const eventId = request.headers.get('x-iluma-event-id') ?? '';
  if (!/^\d{10}$/.test(timestamp) || Math.abs(Date.now()/1000 - Number(timestamp)) > 300 ||
      !/^[a-f0-9]{32}$/.test(nonce) || !/^[a-f0-9]{64}$/.test(signature) || !/^[a-f0-9]{32}$/.test(eventId)) {
    return reply(401);
  }
  const length = request.headers.get('content-length') ?? '';
  if (!/^\d{1,4}$/.test(length) || Number(length) < 1 || Number(length) > 4096 ||
      request.headers.get('content-type')?.split(';',1)[0].trim() !== 'application/json') {
    return reply(400);
  }

  try {
    const body = Buffer.from(await request.arrayBuffer());
    if (body.length !== Number(length)) return reply(400);
    const digest = createHash('sha256').update(body).digest('hex');
    const expected = createHmac('sha256', secret)
      .update(['POST', webhookPath, timestamp, nonce, digest].join('\n')).digest();
    if (!timingSafeEqual(expected, Buffer.from(signature,'hex'))) return reply(401);

    const event = JSON.parse(body.toString('utf8'));
    if (!event || event.event_id !== eventId || event.environment !== 'staging' ||
        event.product_sku !== 'CITY-SANDBOX' || event.currency !== 'EUR' ||
        !Number.isInteger(event.amount_cents) || event.amount_cents < 1 ||
        event.amount_cents > sandboxCheckoutLimitCents ||
        typeof event.external_user_id !== 'string' || !/^city-sandbox-[a-f0-9]{32}$/.test(event.external_user_id)) {
      return reply(422);
    }

    // Sandbox delivery is deliberately side-effect free, including retries.
    return reply(204);
  } catch {
    return reply(400);
  }
}

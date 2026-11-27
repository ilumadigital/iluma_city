import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';

// Auth stays unavailable until current deployed auth schema and secrets are verified.
async function run(req: NextRequest, method: 'GET' | 'POST') {
  if (process.env.CITY_AUTH_ENABLED !== 'true') {
    return NextResponse.json({ error: 'Authentication not enabled' }, { status: 503 });
  }
  try {
    const { getAuthPool, assertRestrictedPool } = await import('@/lib/city-db');
    await assertRestrictedPool(getAuthPool());
    const { auth } = await import('@/lib/city-auth');
    const { toNextJsHandler } = await import('better-auth/next-js');
    const handlers = toNextJsHandler(auth);
    return method === 'GET' ? handlers.GET(req) : handlers.POST(req);
  } catch {
    return NextResponse.json({ error: 'Authentication unavailable' }, { status: 503 });
  }
}
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export function GET(req: NextRequest) { return run(req, 'GET'); }
export function POST(req: NextRequest) { return run(req, 'POST'); }

import { NextResponse } from 'next/server';
import { issueProof, proofCookie, proofLifetime } from '@/lib/city-login-proof';
import { verifyTurnstile } from '@/lib/city-turnstile';

export const runtime = 'nodejs';
const headers = { 'Cache-Control': 'private, no-store' };

export async function POST(request: Request) {
  const origin = new URL(process.env.BETTER_AUTH_URL || 'https://city.iluma.gr').origin;
  if (request.headers.get('origin') !== origin) {
    return NextResponse.json({ code: 'ORIGIN_REQUIRED' }, { status: 403, headers });
  }

  // This approval only unlocks the form. Password submissions use independent tokens.
  const allowed = await verifyTurnstile(
    origin, process.env.CITY_TURNSTILE_SECRET, request.headers.get('x-captcha-response'), 'city_entry',
  );
  if (!allowed) {
    return NextResponse.json({ code: 'CITY_ENTRY_REQUIRED' }, { status: 403, headers });
  }
  try {
    const cookie = proofCookie(origin);
    const proof = issueProof(origin, process.env.BETTER_AUTH_SECRET ?? '');
    const response = NextResponse.json({ allowed: true }, { headers });
    response.cookies.set(cookie.name, proof, { ...cookie.options, maxAge: proofLifetime });
    return response;
  } catch {
    return NextResponse.json({ code: 'ENTRY_UNAVAILABLE' }, { status: 503, headers });
  }
}

import { NextResponse } from 'next/server';
import { checkGreekLocation } from '@/lib/city-greece';
import { issueProof, proofCookie, proofLifetime } from '@/lib/city-login-proof';

export const runtime = 'nodejs';
const headers = { 'Cache-Control': 'private, no-store' };

// This endpoint is public. Bound the body even for chunked requests without Content-Length.
async function readPosition(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) return null;
  let json = '';
  let size = 0;
  const decoder = new TextDecoder();
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return JSON.parse(json + decoder.decode()) as unknown;
    size += value.byteLength;
    if (size > 1024) {
      await reader.cancel();
      return null;
    }
    json += decoder.decode(value, { stream: true });
  }
}

export async function POST(request: Request) {
  const origin = new URL(process.env.BETTER_AUTH_URL || 'https://city.iluma.gr').origin;
  if (request.headers.get('origin') !== origin) {
    return NextResponse.json({ code: 'ORIGIN_REQUIRED' }, { status: 403, headers });
  }

  const cookie = proofCookie(origin);
  function denied(code: string, status: number) {
    const response = NextResponse.json({ code }, { status, headers });
    response.cookies.set(cookie.name, '', { ...cookie.options, maxAge: 0 });
    return response;
  }

  if (
    request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json' ||
    Number(request.headers.get('content-length')) > 1024
  )
    return denied('INVALID_LOCATION', 400);

  const position = await readPosition(request).catch(() => null);
  try {
    const code = checkGreekLocation(position);
    if (code !== 'GR') return denied(code, code === 'OUTSIDE_GREECE' ? 403 : 400);

    const proof = issueProof(origin, process.env.BETTER_AUTH_SECRET ?? '');
    const response = NextResponse.json({ allowed: true }, { headers });
    response.cookies.set(cookie.name, proof, { ...cookie.options, maxAge: proofLifetime });
    return response;
  } catch {
    // Don't log browser coordinates, even when local boundary data is unavailable.
    return denied('LOCATION_UNAVAILABLE', 503);
  }
}

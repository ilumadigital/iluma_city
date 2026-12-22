import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

// Only the approval is carried between the location check and password submission.
// No coordinates, account identifiers or IP addresses go into the cookie.
export const proofLifetime = 300;

export function proofCookie(origin: string) {
  const secure = origin.startsWith('https://');
  return {
    name: secure ? '__Host-city-location' : 'city-location',
    options: { httpOnly: true, secure, sameSite: 'strict' as const, path: '/' },
  };
}

function signature(origin: string, value: string, secret: string) {
  return createHmac('sha256', secret)
    .update(['CITY:login:GR:v1', origin, value].join('\n'))
    .digest('base64url');
}

export function issueProof(origin: string, secret: string, now = Date.now()) {
  if (secret.length < 32) throw new Error('Missing CITY authentication secret');
  const value = now + '.' + randomBytes(16).toString('base64url');
  return value + '.' + signature(origin, value, secret);
}

export function proofRemaining(
  token: string | null | undefined,
  origin: string,
  secret: string,
  now = Date.now(),
) {
  if (secret.length < 32 || !token || !/^\d{13}\.[\w-]{22}\.[\w-]{43}$/.test(token)) return 0;
  const [issued, nonce, mac] = token.split('.');
  const age = now - Number(issued);
  if (age < 0 || age >= proofLifetime * 1000) return 0;
  const expected = signature(origin, issued + '.' + nonce, secret);
  return timingSafeEqual(Buffer.from(mac), Buffer.from(expected)) ? proofLifetime * 1000 - age : 0;
}

import { cookies } from 'next/headers';
import { proofCookie, proofRemaining } from '@/lib/city-login-proof';
import { CityLocationGate } from '@/components/city-location-gate';
import { CityLogin } from '@/components/city-login';
import { requiresTurnstile, siteKey } from '@/lib/city-turnstile';

export const dynamic = 'force-dynamic';
export default async function LoginPage() {
  const origin = new URL(process.env.BETTER_AUTH_URL || 'https://city.iluma.gr').origin;
  const proof = (await cookies()).get(proofCookie(origin).name)?.value;
  const remaining = proofRemaining(proof, origin, process.env.BETTER_AUTH_SECRET ?? '');
  if (!remaining) return <CityLocationGate />;
  const enabled = requiresTurnstile(origin, process.env.CITY_TURNSTILE_SECRET);
  return <CityLogin siteKey={enabled ? siteKey : null} validFor={remaining} />;
}

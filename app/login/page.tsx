import { cookies } from 'next/headers';
import { proofCookie, proofRemaining } from '@/lib/city-login-proof';
import { CityEntry, CityLogin } from '@/components/city-login';
import { requiresTurnstile, siteKey } from '@/lib/city-turnstile';

export const dynamic = 'force-dynamic';
export default async function LoginPage() {
  const origin = new URL(process.env.BETTER_AUTH_URL || 'https://city.iluma.gr').origin;
  const proof = (await cookies()).get(proofCookie(origin).name)?.value;
  const remaining = proofRemaining(proof, origin, process.env.BETTER_AUTH_SECRET ?? '');
  const publicKey = requiresTurnstile(origin, process.env.CITY_TURNSTILE_SECRET) ? siteKey : null;
  if (!remaining) return <CityEntry siteKey={publicKey} />;
  return <CityLogin siteKey={publicKey} validFor={remaining} />;
}

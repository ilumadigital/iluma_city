import { CityLogin } from '@/components/city-login';
import { requiresTurnstile, siteKey } from '@/lib/city-turnstile';

export const dynamic = 'force-dynamic';
export default function LoginPage() {
  const enabled = requiresTurnstile(
    process.env.BETTER_AUTH_URL || 'https://city.iluma.gr',
    process.env.CITY_TURNSTILE_SECRET,
  );
  return <CityLogin siteKey={enabled ? siteKey : null} />;
}

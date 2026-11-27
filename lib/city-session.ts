import 'server-only';
import type { NextRequest } from 'next/server';
import { getCityAuth } from '@/lib/auth';
import { CityAccessError } from '@/lib/city-tenant';

/**
 * Existing Better Auth 1.7.27 instance is the single session authority.
 * Never trust a user ID supplied by HTTP headers or the request body.
 */
export async function getVerifiedCityUserId(request: NextRequest): Promise<string | null> {
  const session = await getCityAuth().api.getSession({ headers: request.headers });
  if (!session?.user?.id) return null;
  if (session.user.twoFactorEnabled !== true) {
    throw new CityAccessError(403, '2FA required');
  }
  return session.user.id;
}

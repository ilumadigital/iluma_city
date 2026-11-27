import 'server-only';
import type { NextRequest } from 'next/server';

/**
 * Explicit stop gate: the live container has an auth handler absent from
 * GitHub main. This must be replaced ONLY after the deployed source,
 * Better Auth instance, and 2FA/session behavior have been verified.
 * Never derive a trusted user ID from an HTTP request header, unverified
 * client-provided user ID, or an unauthenticated `get-session` response.
 */
export async function getVerifiedCityUserId(_req: NextRequest): Promise<string | null> {
  throw new Error('CITY_AUTH_SESSION_ADAPTER_NOT_VERIFIED');
}

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { gemiKeyForOrganization, lookupGemiCompany, normalizeGemiVat } from '@/lib/city-gemi';
import { getVerifiedCityUserId } from '@/lib/city-session';
import { CityAccessError, withCityTenant } from '@/lib/city-tenant';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const maxPayload = 256;
const json = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

async function readVat(req: NextRequest): Promise<string | null> {
  if (!req.body || Number(req.headers.get('content-length')) > maxPayload) return null;
  const reader = req.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0;
  let body = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return normalizeGemiVat(JSON.parse(body + decoder.decode())?.afm);
      bytes += value.byteLength;
      if (bytes > maxPayload) return null;
      body += decoder.decode(value, { stream: true });
    }
  } catch {
    return null;
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export async function POST(req: NextRequest) {
  if (process.env.CITY_CRM_ENABLED !== 'true') return json({ code: 'CRM_DISABLED' }, 503);
  try {
    const userId = await getVerifiedCityUserId(req);
    if (!userId) return json({ code: 'UNAUTHORIZED' }, 401);
    if (req.headers.get('origin') !== process.env.BETTER_AUTH_URL) return json({ code: 'INVALID_ORIGIN' }, 403);
    if (req.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json')
      return json({ code: 'JSON_REQUIRED' }, 415);
    const afm = await readVat(req);
    if (!afm) return json({ code: 'INVALID_GREEK_VAT' }, 400);

    const key = await withCityTenant(userId, req.headers.get('x-city-organization-id'), 'read',
      async (_db, organizationId, role) => {
        if (role !== 'owner' && role !== 'admin') throw new CityAccessError(403, 'Requires CITY owner/admin');
        return gemiKeyForOrganization(organizationId);
      });
    if (!key) return json({ code: 'GEMI_NOT_CONFIGURED' }, 503);
    return json(await lookupGemiCompany(afm, key));
  } catch (error) {
    if (error instanceof CityAccessError && error.status < 500) return json({ code: 'CITY_ACCESS' }, error.status);
    return json({ code: 'GEMI_UNAVAILABLE' }, 502);
  }
}

import type { NextRequest } from 'next/server';
import { withCityTenant } from '@/lib/city-tenant';
import { backstageConfig, backstageSummary, signedReference } from '@/lib/city-backstage';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const missing = () => new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
export async function POST(req: NextRequest) {
  const c = backstageConfig();
  if (
    !c ||
    process.env.CITY_CRM_ENABLED !== 'true' ||
    req.headers.has('origin') ||
    req.headers.get('content-type') !== 'application/json' ||
    !/^\d{1,4}$/.test(req.headers.get('content-length') ?? '')
  )
    return missing();
  try {
    const ref = signedReference(
      await req.text(),
      req.headers.get('x-city-timestamp'),
      req.headers.get('x-city-signature'),
      c.secret,
    );
    if (!ref) return missing();
    const data = await withCityTenant(c.actor, c.org, 'finance', (db, org) => backstageSummary(db, org, ref));
    return data ? Response.json(data, { headers: { 'Cache-Control': 'private, no-store' } }) : missing();
  } catch {
    return missing();
  }
}

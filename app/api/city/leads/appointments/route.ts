import { NextResponse, type NextRequest } from 'next/server';
import { getVerifiedCityUserId } from '@/lib/city-session';
import { withCityTenant, CityAccessError } from '@/lib/city-tenant';
import { calendarCancellations } from '@/lib/city-calendar-cancellations';
import { savedMeetings, loadMeetings } from '@/lib/city-lead-meetings';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const json = (data: unknown, status = 200) =>
  NextResponse.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });

export async function GET(req: NextRequest) {
  try {
    if (process.env.CITY_CRM_ENABLED !== 'true') return json({}, 503);
    const user = await getVerifiedCityUserId(req);
    if (!user) return json({}, 401);
    const source = req.nextUrl.searchParams.get('source') ?? 'lead';
    if (source !== 'lead' && source !== 'client') return json({},400);
    const ids = [...new Set((req.nextUrl.searchParams.get('ids') ?? '').split(','))];
    if (ids.length > 100 || ids.some((id) => !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)))
      return json({}, 400);
    const data = await withCityTenant(user, req.headers.get('x-city-organization-id'), 'write', (db, org) =>
      savedMeetings(db, org, ids, source),
    );
    const fresh = req.nextUrl.searchParams.get('fresh') === '1';
    return json(await loadMeetings(data, fresh, calendarCancellations(user, data.org)));
  } catch (e) {
    return json({}, e instanceof CityAccessError ? e.status : 503);
  }
}

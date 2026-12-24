import { NextResponse, type NextRequest } from 'next/server';
import { getVerifiedCityUserId } from '@/lib/city-session';
import { CityAccessError, withCityTenant } from '@/lib/city-tenant';
import { FinancialInputError } from '@/lib/city-financial-fields';
import { calendarCancellations } from '@/lib/city-calendar-cancellations';
import { readAgenda, renderAgenda } from '@/lib/city-agenda';
import { removeSlot, finishRemovals } from '@/lib/city-agenda-remove';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const json = (data: unknown, status = 200) =>
  NextResponse.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });

async function handle(request: NextRequest) {
  try {
    if (process.env.CITY_CRM_ENABLED !== 'true') return json({}, 503);
    const actor = await getVerifiedCityUserId(request);
    if (!actor) return json({}, 401);
    const org = request.headers.get('x-city-organization-id');
    if (request.method === 'GET') {
      const data = await withCityTenant(actor, org, 'read', (db, id, role) =>
        readAgenda(db, id, role, request.nextUrl.searchParams.get('month') ?? ''),
      );
      return json(await renderAgenda(data, calendarCancellations(actor, data.org)));
    }
    if (request.headers.get('origin') !== process.env.BETTER_AUTH_URL) return json({}, 403);
    if (
      request.headers.get('content-type') !== 'application/json' ||
      !/^\d{1,4}$/.test(request.headers.get('content-length') ?? '')
    )
      return json({}, 400);
    const input = await request.json();
    if (
      !input ||
      !['remove', 'retry', 'resolve'].includes(input.action) ||
      typeof input.google !== 'boolean' ||
      (input.action === 'retry' && !input.google)
    )
      return json({}, 400);
    const { id, jobs } = await withCityTenant(actor, org, 'write', async (db, id) => ({
      id,
      jobs: await removeSlot(db, id, input),
    }));
    return json({ pending: !(await finishRemovals(actor, id, jobs)) });
  } catch (e) {
    if (e instanceof FinancialInputError || e instanceof SyntaxError)
      return json({ error: 'Έλεγξε την επιλογή και την αιτιολογία.' }, 400);
    if (e instanceof CityAccessError) return json({ error: e.message }, e.status);
    return json({ error: 'Δεν ολοκληρώθηκε η ενημέρωση του ημερολογίου.' }, 503);
  }
}
export { handle as GET, handle as POST };

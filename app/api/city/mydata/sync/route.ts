import { NextResponse, type NextRequest } from 'next/server';
import { getVerifiedCityUserId } from '@/lib/city-session';
import { CityAccessError, withCityTenant } from '@/lib/city-tenant';
import { scheduleSync, syncAvailable, syncStatus } from '@/lib/city-mydata-sync';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const json = (value: unknown, status = 200) =>
  NextResponse.json(value, { status, headers: { 'Cache-Control': 'private, no-store' } });
async function handle(req: NextRequest, write: boolean) {
  try {
    if (process.env.CITY_CRM_ENABLED !== 'true') throw new CityAccessError(503, 'Ανενεργό CRM.');
    const actor = await getVerifiedCityUserId(req);
    if (!actor) throw new CityAccessError(401, 'Απαιτείται σύνδεση.');
    if (
      write &&
      (req.headers.get('origin') !== process.env.BETTER_AUTH_URL ||
        req.headers.get('content-type') !== 'application/json' ||
        !/^\d{1,4}$/.test(req.headers.get('content-length') || ''))
    )
      throw new CityAccessError(403, 'Μη έγκυρο αίτημα.');
    const input = write ? await req.json() : null;
    return json(
      await withCityTenant(
        actor,
        req.headers.get('x-city-organization-id'),
        'finance',
        async (db, org, role) => {
          if (role === 'finance') throw new CityAccessError(403, 'Απαιτείται διαχειριστής.');
          if (write) {
            if (
              typeof input?.enabled !== 'boolean' ||
              !Number.isSafeInteger(input.version) ||
              input.version < 0
            )
              throw new CityAccessError(400, 'Έλεγξε τις επιλογές.');
            if (
              input.enabled &&
              (!syncAvailable() ||
                !process.env.CITY_FINANCIAL_AUTOMATION_ACTOR ||
                process.env.CITY_FINANCIAL_AUTOMATION_ORG !== org)
            )
              throw new CityAccessError(409, 'Έλεγξε τη ρύθμιση ανάγνωσης και τον worker.');
            await scheduleSync(db, org, actor, input.enabled, input.version);
          }
          return syncStatus(db, org);
        },
      ),
    );
  } catch (e) {
    return e instanceof CityAccessError
      ? json({ error: e.message }, e.status)
      : json({ error: 'Η κατάσταση του συγχρονισμού δεν είναι διαθέσιμη.' }, 503);
  }
}
export async function GET(req: NextRequest) {
  return handle(req, false);
}
export async function POST(req: NextRequest) {
  return handle(req, true);
}

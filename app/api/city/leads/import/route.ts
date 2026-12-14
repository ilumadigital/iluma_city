import { NextResponse, type NextRequest } from 'next/server';
import { insertLeadBatch } from '@/lib/city-lead-batch';
import { getVerifiedCityUserId } from '@/lib/city-session';
import { withCityTenant, CityAccessError } from '@/lib/city-tenant';
import { leadRows } from '@/lib/city-lead-import';
export const runtime = 'nodejs';
export async function POST(req: NextRequest) {
  try {
    if (process.env.CITY_CRM_ENABLED !== 'true' || req.headers.get('origin') !== process.env.BETTER_AUTH_URL)
      throw new CityAccessError(403, 'Δεν επιτρέπεται η εισαγωγή.');
    if (
      req.headers.get('content-type') !== 'text/csv' ||
      !/^\d{1,6}$/.test(req.headers.get('content-length') ?? '') ||
      Number(req.headers.get('content-length')) > 200000
    )
      throw new CityAccessError(413, 'Όριο CSV 200 KB.');
    const actor = await getVerifiedCityUserId(req);
    if (!actor) throw new CityAccessError(401, 'Απαιτείται σύνδεση.');
    let records;
    try {
      records = leadRows(await req.text());
    } catch {
      throw new CityAccessError(400, 'Έλεγξε το CSV.');
    }
    return NextResponse.json(
      await withCityTenant(actor, req.headers.get('x-city-organization-id'), 'write', async (db, org) => {
        return insertLeadBatch(db, org, actor, records);
      }),
    );
  } catch (e) {
    return NextResponse.json(
      { error: 'Δεν ολοκληρώθηκε η εισαγωγή.' },
      { status: e instanceof CityAccessError ? e.status : 503 },
    );
  }
}

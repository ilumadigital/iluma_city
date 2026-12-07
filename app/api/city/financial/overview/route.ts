import { NextResponse, type NextRequest } from 'next/server';
import { readFinancialOverview } from '@/lib/city-financial-overview';
import { getVerifiedCityUserId } from '@/lib/city-session';
import { CityAccessError, withCityTenant } from '@/lib/city-tenant';

export const runtime='nodejs';
export const dynamic='force-dynamic';
const json=(body:unknown,status=200)=>NextResponse.json(body,{status,headers:{'Cache-Control':'no-store'}});

export async function GET(req:NextRequest) {
  try {
    if (process.env.CITY_CRM_ENABLED!=='true') throw new CityAccessError(503,'Η οικονομική διαχείριση είναι ανενεργή.');
    const actor=await getVerifiedCityUserId(req);
    if (!actor) throw new CityAccessError(401,'Απαιτείται σύνδεση.');
    const days=req.nextUrl.searchParams.get('days')??'30';
    if (!['7','30','90'].includes(days)) throw new CityAccessError(400,'Μη έγκυρο διάστημα.');
    return json(await withCityTenant(actor,req.headers.get('x-city-organization-id'),'finance',
      (db,org)=>readFinancialOverview(db,org,Number(days))));
  } catch (issue) {
    if (issue instanceof CityAccessError) return json({error:issue.message},issue.status);
    return json({error:'Η οικονομική επισκόπηση δεν είναι διαθέσιμη.'},503);
  }
}

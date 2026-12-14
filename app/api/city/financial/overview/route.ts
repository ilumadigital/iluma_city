import { readReport } from '@/lib/city-financial-reports';
import { NextResponse, type NextRequest } from 'next/server';
import { readFinancialOverview } from '@/lib/city-financial-overview';
import { isReceiptDate } from '@/lib/city-receipt-amounts';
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
    const params=req.nextUrl.searchParams;
    const mode=params.get('report');
    if(mode!==null){
      const offset=params.get('offset')??'0',year=params.get('year')??'';
      if((mode!=='year'&&mode!=='remaining')||!/^\d{1,6}$/.test(offset)||!/^(19|20)\d{2}$/.test(year))
        throw new CityAccessError(400,'Μη έγκυρη αναφορά.');
      return json(await withCityTenant(actor,req.headers.get('x-city-organization-id'),'finance',
        (db,org)=>readReport(db,org,mode,Number(year),Number(offset),params.get('overdue')==='1')));
    }
    const days=params.get('days')??'30';
    const range=params.get('range')??'list';
    const date=params.get('date');
    if (!['7','30','60','90','365'].includes(days) ||
        (range!=='list'&&range!=='day'&&range!=='week'&&range!=='month') ||
        (date!==null&&!isReceiptDate(date))) throw new CityAccessError(400,'Μη έγκυρο διάστημα.');
    return json(await withCityTenant(actor,req.headers.get('x-city-organization-id'),'finance',
      (db,org)=>readFinancialOverview(db,org,Number(days),range,date)));
  } catch (issue) {
    if (issue instanceof CityAccessError) return json({error:issue.message},issue.status);
    return json({error:'Η οικονομική επισκόπηση δεν είναι διαθέσιμη.'},503);
  }
}

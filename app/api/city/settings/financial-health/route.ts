import { NextResponse, type NextRequest } from 'next/server';
import { dueSubscriptions } from '@/lib/city-recurring-billing';
import { dueFinancialInstallments } from '@/lib/city-financial-db';
import { readFinancialMailHealth,readMailActivity } from '@/lib/city-financial-history';
import { financialDeliveryConfig } from '@/lib/city-financial-mail';
import { getVerifiedCityUserId } from '@/lib/city-session';
import { CityAccessError, withCityTenant } from '@/lib/city-tenant';

export const runtime='nodejs';
export const dynamic='force-dynamic';
const json=(value:unknown,status=200)=>NextResponse.json(value,{status,headers:{'Cache-Control':'no-store'}});

export async function GET(req:NextRequest) {
  try {
    if (process.env.CITY_CRM_ENABLED!=='true') throw new CityAccessError(503,'Η οικονομική διαχείριση είναι ανενεργή.');
    const actor=await getVerifiedCityUserId(req);
    if (!actor) throw new CityAccessError(401,'Απαιτείται σύνδεση.');
    const offset=req.nextUrl.searchParams.get('offset')??'0';
    if(!/^\d{1,6}$/.test(offset))throw new CityAccessError(400,'Μη έγκυρη σελίδα.');
    return json(await withCityTenant(actor,req.headers.get('x-city-organization-id'),'finance',async (db,org)=>{
      // Worker configuration is process-wide. Only report it for its configured organization.
      const configured=process.env.CITY_FINANCIAL_AUTOMATION_ORG===org;
      const worker=Boolean(configured&&process.env.CITY_FINANCIAL_AUTOMATION_ACTOR&&
        /^[a-f0-9]{64}$/i.test(process.env.CITY_FINANCIAL_WORKER_TOKEN??''));
      return {
        queue:await readFinancialMailHealth(db,org),
        activity:await readMailActivity(db,org,Number(offset),req.nextUrl.searchParams.get('failed')==='1'),
        cycles:(await dueSubscriptions(db,org)).length,
        installments:(await dueFinancialInstallments(db,org)).length,
        delivery:configured?financialDeliveryConfig()?.mode??'off':'off',
        worker:!worker?'unconfigured':process.env.CITY_FINANCIAL_AUTOMATIONS_PAUSED==='true'?'paused':'configured'
      };
    }));
  } catch (issue) {
    if (issue instanceof CityAccessError) return json({error:issue.message},issue.status);
    return json({error:'Η κατάσταση της οικονομικής ουράς δεν είναι διαθέσιμη.'},503);
  }
}

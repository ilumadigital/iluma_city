import { NextResponse, type NextRequest } from 'next/server';
import { readFinancialMailHealth } from '@/lib/city-financial-history';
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
    return json(await withCityTenant(actor,req.headers.get('x-city-organization-id'),'finance',async (db,org)=>{
      // Worker configuration is process-wide. Only report it for its configured organization.
      const configured=process.env.CITY_FINANCIAL_AUTOMATION_ORG===org;
      const worker=Boolean(configured&&process.env.CITY_FINANCIAL_AUTOMATION_ACTOR&&
        /^[a-f0-9]{64}$/i.test(process.env.CITY_FINANCIAL_WORKER_TOKEN??''));
      return {
        queue:await readFinancialMailHealth(db,org),
        delivery:configured?financialDeliveryConfig()?.mode??'off':'off',
        worker:!worker?'unconfigured':process.env.CITY_FINANCIAL_AUTOMATIONS_PAUSED==='true'?'paused':'configured'
      };
    }));
  } catch (issue) {
    if (issue instanceof CityAccessError) return json({error:issue.message},issue.status);
    return json({error:'Η κατάσταση της οικονομικής ουράς δεν είναι διαθέσιμη.'},503);
  }
}

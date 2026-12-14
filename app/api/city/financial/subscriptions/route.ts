import { NextResponse, type NextRequest } from 'next/server';
import { listSubscriptions,writeSubscription } from '@/lib/city-recurring-billing';
import { financialId, FinancialInputError } from '@/lib/city-financial-fields';
import { getVerifiedCityUserId } from '@/lib/city-session';
import { CityAccessError, withCityTenant } from '@/lib/city-tenant';

export const runtime='nodejs';
export const dynamic='force-dynamic';
const json=(value:unknown,status=200)=>NextResponse.json(value,{status,headers:{'Cache-Control':'no-store'}});

function failure(issue:unknown) {
  if (issue instanceof CityAccessError) return json({error:issue.message},issue.status);
  if (issue instanceof FinancialInputError) return json({error:issue.message},400);
  if (issue instanceof SyntaxError) return json({error:'Μη έγκυρα στοιχεία.'},400);
  return json({error:'Η διαχείριση συνδρομών δεν είναι διαθέσιμη.'},503);
}

async function verified(req:NextRequest) {
  if (process.env.CITY_CRM_ENABLED!=='true') throw new CityAccessError(503,'Η οικονομική διαχείριση είναι ανενεργή.');
  const actor = await getVerifiedCityUserId(req);
  if (!actor) throw new CityAccessError(401,'Απαιτείται σύνδεση.');
  return actor;
}

export async function GET(req:NextRequest) {
  try {
    const actor=await verified(req);
    const mode=req.nextUrl.searchParams.get('mode')??'monthly';
    const offset=req.nextUrl.searchParams.get('offset')??'0';
    const client=req.nextUrl.searchParams.get('client');
    const clientId=client===null?null:financialId(client);
    if (!['monthly','renewals'].includes(mode)||!/^\d{1,6}$/.test(offset)) throw new FinancialInputError('Μη έγκυρη προβολή.');
    return json(await withCityTenant(actor,req.headers.get('x-city-organization-id'),'finance',
      (db,org)=>listSubscriptions(db,org,mode,Number(offset),clientId,req.nextUrl.searchParams.get('filter')||'all')));
  } catch (issue) { return failure(issue); }
}

export async function POST(req:NextRequest) {
  try {
    const actor=await verified(req);
    if (req.headers.get('origin')!==process.env.BETTER_AUTH_URL) throw new CityAccessError(403,'Μη έγκυρη προέλευση.');
    const length=req.headers.get('content-length');
    if (!length||!/^[0-9]{1,5}$/.test(length)||Number(length)>16000) throw new CityAccessError(413,'Το αίτημα είναι πολύ μεγάλο.');
    if (req.headers.get('content-type')?.split(';',1)[0].trim()!=='application/json')
      throw new CityAccessError(415,'Απαιτούνται στοιχεία JSON.');
    const data=await req.json();
    if (!data||typeof data!=='object'||Array.isArray(data)) throw new FinancialInputError('Μη έγκυρα στοιχεία.');
    return json(await withCityTenant(actor,req.headers.get('x-city-organization-id'),'finance',
      (db,org)=>writeSubscription(db,org,actor,data)));
  } catch (issue) { return failure(issue); }
}

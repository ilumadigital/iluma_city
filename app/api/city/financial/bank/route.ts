import { NextResponse, type NextRequest } from 'next/server';
import { bankAccounts, bankUploadEnabled, listBankSubmissions, reviewBankSubmission, saveBankAccount } from '@/lib/city-bank-transfers';
import { FinancialInputError } from '@/lib/city-financial-fields';
import { getVerifiedCityUserId } from '@/lib/city-session';
import { CityAccessError, withCityTenant } from '@/lib/city-tenant';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const json = (body:unknown,status=200)=>NextResponse.json(body,{status,headers:{'Cache-Control':'no-store'}});

function failure(issue:unknown) {
  if (issue instanceof CityAccessError) return json({error:issue.message},issue.status);
  if (issue instanceof FinancialInputError) return json({error:issue.message},400);
  if (issue instanceof SyntaxError) return json({error:'Μη έγκυρα στοιχεία.'},400);
  return json({error:'Η διαχείριση καταθέσεων δεν είναι διαθέσιμη.'},503);
}

async function verified(req:NextRequest) {
  if (process.env.CITY_CRM_ENABLED!=='true') throw new CityAccessError(503,'Η οικονομική διαχείριση είναι ανενεργή.');
  const actor = await getVerifiedCityUserId(req);
  if (!actor) throw new CityAccessError(401,'Απαιτείται σύνδεση.');
  return actor;
}

function checkAdmin(role:string) {
  if (role!=='owner'&&role!=='admin') throw new CityAccessError(403,'Απαιτείται ρόλος Owner ή Admin.');
}

export async function GET(req:NextRequest) {
  try {
    const actor = await verified(req);
    return await withCityTenant(actor,req.headers.get('x-city-organization-id'),'finance',async (db,org,role)=>{
      if (req.nextUrl.searchParams.get('view')==='accounts') {
        checkAdmin(role);
        return json({accounts:await bankAccounts(db,org),uploadConfigured:bankUploadEnabled()});
      }
      const offset=req.nextUrl.searchParams.get('offset')??'0';
      if (!/^\d{1,6}$/.test(offset)) throw new FinancialInputError('Μη έγκυρη σελίδα.');
      return json(await listBankSubmissions(db,org,Number(offset)));
    });
  } catch (issue) { return failure(issue); }
}

export async function POST(req:NextRequest) {
  try {
    const actor = await verified(req);
    if (req.headers.get('origin')!==process.env.BETTER_AUTH_URL) throw new CityAccessError(403,'Μη έγκυρη προέλευση.');
    if (req.headers.get('content-type')?.split(';',1)[0].trim()!=='application/json')
      throw new CityAccessError(415,'Απαιτούνται στοιχεία JSON.');
    const length = req.headers.get('content-length');
    if (!length||!/^[0-9]{1,4}$/.test(length)||Number(length)>8192) throw new CityAccessError(413,'Το αίτημα είναι πολύ μεγάλο.');
    const body = await req.json();
    if (!body||typeof body!=='object'||Array.isArray(body)) throw new FinancialInputError('Μη έγκυρα στοιχεία.');
    return await withCityTenant(actor,req.headers.get('x-city-organization-id'),'finance',async (db,org,role)=>{
      if (body.view==='accounts') {
        checkAdmin(role);
        await saveBankAccount(db,org,body);
        return json({saved:true});
      }
      return json(await reviewBankSubmission(db,org,actor,body));
    });
  } catch (issue) { return failure(issue); }
}

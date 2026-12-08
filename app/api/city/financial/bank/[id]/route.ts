import { NextResponse, type NextRequest } from 'next/server';
import { getBankPdf } from '@/lib/city-bank-transfers';
import { financialId, FinancialInputError } from '@/lib/city-financial-fields';
import { getVerifiedCityUserId } from '@/lib/city-session';
import { CityAccessError, withCityTenant } from '@/lib/city-tenant';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req:NextRequest,{params}:{params:Promise<{id:string}>}) {
  try {
    if (process.env.CITY_CRM_ENABLED!=='true') throw new CityAccessError(503,'Η οικονομική διαχείριση είναι ανενεργή.');
    const actor=await getVerifiedCityUserId(req);
    if (!actor) throw new CityAccessError(401,'Απαιτείται σύνδεση.');
    const id=financialId((await params).id);
    return await withCityTenant(actor,req.headers.get('x-city-organization-id'),'finance',async (db,org)=>{
      const file=await getBankPdf(db,org,actor,id);
      if (!file) throw new CityAccessError(404,'Το καταθετήριο δεν βρέθηκε.');
      return file;
    });
  } catch (issue) {
    const status=issue instanceof CityAccessError?issue.status:issue instanceof FinancialInputError?400:503;
    return NextResponse.json({error:status===503?'Το καταθετήριο δεν είναι διαθέσιμο.':(issue as Error).message},
      {status,headers:{'Cache-Control':'no-store'}});
  }
}

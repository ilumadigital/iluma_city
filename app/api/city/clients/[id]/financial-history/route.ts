import { NextResponse, type NextRequest } from 'next/server';
import { readClientCommunications, readClientDocuments } from '@/lib/city-financial-history';
import { financialId, FinancialInputError } from '@/lib/city-financial-fields';
import { getVerifiedCityUserId } from '@/lib/city-session';
import { CityAccessError, withCityTenant } from '@/lib/city-tenant';

export const runtime='nodejs';
export const dynamic='force-dynamic';
const json=(value:unknown,status=200)=>NextResponse.json(value,{status,headers:{'Cache-Control':'no-store'}});

export async function GET(req:NextRequest,{params}:{params:Promise<{id:string}>}) {
  try {
    if (process.env.CITY_CRM_ENABLED!=='true') throw new CityAccessError(503,'Η οικονομική διαχείριση είναι ανενεργή.');
    const actor=await getVerifiedCityUserId(req);
    if (!actor) throw new CityAccessError(401,'Απαιτείται σύνδεση.');
    const clientId=financialId((await params).id);
    const offset=req.nextUrl.searchParams.get('offset')??'0';
    const view=req.nextUrl.searchParams.get('view');
    if (!/^\d{1,6}$/.test(offset)||(view!=='documents'&&view!=='communications'))
      throw new FinancialInputError('Μη έγκυρη προβολή ιστορικού.');
    return json(await withCityTenant(actor,req.headers.get('x-city-organization-id'),'finance',async (db,org)=>{
      const client=await db.query('SELECT 1 FROM city_crm.clients WHERE organization_id=$1 AND id=$2 AND deleted_at IS NULL',[org,clientId]);
      if (!client.rowCount) throw new CityAccessError(404,'Ο πελάτης δεν είναι διαθέσιμος.');
      const read=view==='documents'?readClientDocuments:readClientCommunications;
      return read(db,org,clientId,Number(offset));
    }));
  } catch (issue) {
    if (issue instanceof CityAccessError) return json({error:issue.message},issue.status);
    if (issue instanceof FinancialInputError) return json({error:issue.message},400);
    return json({error:'Το οικονομικό ιστορικό δεν είναι διαθέσιμο.'},503);
  }
}

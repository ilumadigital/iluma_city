import { NextResponse, type NextRequest } from 'next/server';
import { getFinancialDocument, pdfResponse, persistDocumentPdf } from '@/lib/city-financial-documents';
import { financialId, FinancialInputError } from '@/lib/city-financial-fields';
import { getVerifiedCityUserId } from '@/lib/city-session';
import { CityAccessError, withCityTenant } from '@/lib/city-tenant';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest,{params}:{params:Promise<{id:string}>}) {
  try {
    if (process.env.CITY_CRM_ENABLED!=='true') throw new CityAccessError(503,'Η οικονομική διαχείριση είναι ανενεργή.');
    const user = await getVerifiedCityUserId(req);
    if (!user) throw new CityAccessError(401,'Απαιτείται σύνδεση.');
    const id = financialId((await params).id);
    return await withCityTenant(user,req.headers.get('x-city-organization-id'),'finance',async (db,org)=>{
      const document = await getFinancialDocument(db,org,id);
      if (!document) throw new CityAccessError(404,'Το έγγραφο δεν βρέθηκε.');
      const pdf = await persistDocumentPdf(db,org,document);
      return pdfResponse(pdf,document.kind);
    });
  } catch (issue) {
    const status = issue instanceof CityAccessError ? issue.status : issue instanceof FinancialInputError ? 400 : 503;
    return NextResponse.json({error:status===503?'Το PDF δεν είναι διαθέσιμο.':(issue as Error).message},
      {status,headers:{'Cache-Control':'no-store'}});
  }
}

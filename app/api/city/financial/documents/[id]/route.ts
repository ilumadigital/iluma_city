import { NextResponse, type NextRequest } from 'next/server';
import { getFinancialDocument, pdfResponse, persistDocumentPdf } from '@/lib/city-financial-documents';
import { financialId, FinancialInputError } from '@/lib/city-financial-fields';
import { cardAmountPreview } from '@/lib/city-payment-page';
import { readProformaRequest } from '@/lib/city-payment-links';
import { getVerifiedCityUserId } from '@/lib/city-session';
import { CityAccessError, withCityTenant } from '@/lib/city-tenant';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type DocumentParams = {params:Promise<{id:string}>};

async function documentResponse(req:NextRequest,{params}:DocumentParams,submitted=false) {
  const preview = req.nextUrl.searchParams.get('preview')==='card';
  try {
    if (process.env.CITY_CRM_ENABLED!=='true') throw new CityAccessError(503,'Η οικονομική διαχείριση είναι ανενεργή.');
    const user = await getVerifiedCityUserId(req);
    if (!user) throw new CityAccessError(401,'Απαιτείται σύνδεση.');
    let fields:FormData|undefined;
    if (submitted) {
      if (!preview) return new Response(null,{status:405,headers:{Allow:'GET'}});
      if (req.headers.get('origin')!==process.env.BETTER_AUTH_URL) throw new CityAccessError(403,'Μη έγκυρη προέλευση.');
      const length = req.headers.get('content-length') ?? '';
      if (!req.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded') ||
          !/^\d{1,3}$/.test(length)) throw new CityAccessError(400,'Μη έγκυρη φόρμα ποσού.');
      fields = await req.formData();
    }
    const id = financialId((await params).id);
    return await withCityTenant(user,req.headers.get('x-city-organization-id'),'finance',async (db,org)=>{
      if (preview) {
        const request = await readProformaRequest(db,org,id);
        if (!request) throw new CityAccessError(404,'Το προτιμολόγιο δεν βρέθηκε.');
        return cardAmountPreview(request,fields);
      }
      const document = await getFinancialDocument(db,org,id);
      if (!document) throw new CityAccessError(404,'Το έγγραφο δεν βρέθηκε.');
      const pdf = await persistDocumentPdf(db,org,document);
      return pdfResponse(pdf,document.kind);
    });
  } catch (issue) {
    const status = issue instanceof CityAccessError ? issue.status : issue instanceof FinancialInputError ? 400 : 503;
    const unavailable = preview ? 'Η προεπισκόπηση ποσού δεν είναι διαθέσιμη.' : 'Το PDF δεν είναι διαθέσιμο.';
    return NextResponse.json({error:status===503?unavailable:(issue as Error).message},
      {status,headers:{'Cache-Control':'no-store'}});
  }
}

export function GET(req:NextRequest,params:DocumentParams) {
  return documentResponse(req,params);
}

export function POST(req:NextRequest,params:DocumentParams) {
  return documentResponse(req,params,true);
}

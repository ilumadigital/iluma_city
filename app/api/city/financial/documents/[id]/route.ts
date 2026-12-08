import { NextResponse, type NextRequest } from 'next/server';
import { getFinancialDocument, pdfResponse, persistDocumentPdf } from '@/lib/city-financial-documents';
import { financialAmount, financialId, FinancialInputError } from '@/lib/city-financial-fields';
import { cardAmountPreview, paymentHtml } from '@/lib/city-payment-page';
import { cityGatewayProvider, gatewayCredentials, startSandboxCheckout } from '@/lib/city-gateway';
import { decryptIntegrationCredentials } from '@/lib/city-settings-crypto';
import { escapeHtml, readProformaRequest } from '@/lib/city-payment-links';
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
    const resolved = await withCityTenant(user,req.headers.get('x-city-organization-id'),'finance',async (db,org,role)=>{
      if (preview) {
        const request = await readProformaRequest(db,org,id);
        if (!request) throw new CityAccessError(404,'Το προτιμολόγιο δεν βρέθηκε.');
        const canStartSandbox = id===process.env.CITY_GATEWAY_SANDBOX_DOCUMENT_ID &&
          (role==='owner'||role==='admin') && request.snapshot.currency==='EUR';
        if (fields?.get('action')!=='sandbox-checkout') return cardAmountPreview(request,fields,canStartSandbox);
        if (!canStartSandbox) throw new CityAccessError(403,'Το δοκιμαστικό checkout δεν είναι διαθέσιμο για αυτό το έγγραφο.');
        const balance = BigInt(request.snapshot.amountCents)-BigInt(request.paidCents);
        if (balance<=BigInt(0)) throw new CityAccessError(409,'Το αίτημα έχει εξοφληθεί.');
        const cents = financialAmount(fields.get('amount'),'Ποσό προς πληρωμή');
        const {rows:[saved]}=await db.query<{encrypted_payload:string}>(
          'SELECT encrypted_payload FROM city_crm.integration_credentials WHERE organization_id=$1 AND provider=$2',
          [org,cityGatewayProvider]);
        if (!saved) throw new CityAccessError(409,'Δεν έχουν αποθηκευτεί στοιχεία Gateway Staging.');
        const credentials=gatewayCredentials(decryptIntegrationCredentials(org,cityGatewayProvider,saved.encrypted_payload));
        return {org,credentials,amountCents:Number(cents)};
      }
      const document = await getFinancialDocument(db,org,id);
      if (!document) throw new CityAccessError(404,'Το έγγραφο δεν βρέθηκε.');
      const pdf = await persistDocumentPdf(db,org,document);
      return pdfResponse(pdf,document.kind);
    });
    if (resolved instanceof Response) return resolved;
    const url=await startSandboxCheckout(resolved.credentials,resolved.org,id,resolved.amountCents);
    const amount=new Intl.NumberFormat('el-GR',{style:'currency',currency:'EUR'}).format(resolved.amountCents/100);
    return paymentHtml('Δοκιμαστικό checkout Nexi',
      '<p>Ποσό δοκιμής <strong>'+escapeHtml(amount)+'</strong>.</p>'+
      '<a href="'+escapeHtml(url)+'" rel="noreferrer">Άνοιγμα Nexi Sandbox</a>');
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

import { NextResponse, type NextRequest } from 'next/server';
import { getFinancialDocument, pdfResponse, persistDocumentPdf } from '@/lib/city-financial-documents';
import { financialAmount, financialId, FinancialInputError } from '@/lib/city-financial-fields';
import { cardAmountPreview, paymentHtml } from '@/lib/city-payment-page';
import { nexiSandboxDocumentId, nexiSandboxOrderId, startNexiSandboxCheckout } from '@/lib/city-nexi-sandbox';
import { testPaymentLinkConfig } from '@/lib/city-financial-mail';
import { nexiSandboxAutomation, registerNexiSandboxAttempt, validNexiSandboxToken } from '@/lib/city-nexi-sandbox-notification';
import { deliverNexiSandboxReceipt, prepareNexiSandboxReceipt } from '@/lib/city-nexi-sandbox-receipt';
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
    const organization=req.headers.get('x-city-organization-id');
    const resolved = await withCityTenant(user,organization,'finance',async (db,org,role)=>{
      if (preview) {
        const request = await readProformaRequest(db,org,id);
        if (!request) throw new CityAccessError(404,'Το προτιμολόγιο δεν βρέθηκε.');
        const canStartSandbox = id===nexiSandboxDocumentId() &&
          (role==='owner'||role==='admin') && request.snapshot.currency==='EUR';
        const action=fields?.get('action');
        if (!fields || (action!=='sandbox-checkout' && action!=='sandbox-receipt')) {
          return cardAmountPreview(request,fields,canStartSandbox,Boolean(testPaymentLinkConfig()));
        }
        if (!canStartSandbox) throw new CityAccessError(403,'Το δοκιμαστικό checkout δεν είναι διαθέσιμο για αυτό το έγγραφο.');
        const balance = BigInt(request.snapshot.amountCents)-BigInt(request.paidCents);
        if (balance<=BigInt(0)) throw new CityAccessError(409,'Το αίτημα έχει εξοφληθεί.');
        const cents = financialAmount(fields.get('amount'),'Ποσό προς πληρωμή');
        if (cents!==balance || fields.getAll('amount').length!==1)
          throw new CityAccessError(409,'Το ποσό διαφέρει από το υπόλοιπο του αιτήματος.');
        const attempt=req.nextUrl.searchParams.get('testAttempt');
        const orderId=nexiSandboxOrderId(org,id,Number(cents),attempt===null?undefined:financialId(attempt));
        if (action==='sandbox-receipt') {
          const config=testPaymentLinkConfig();
          if (!config) throw new CityAccessError(409,'Η αποστολή δοκιμαστικής απόδειξης δεν είναι ενεργή.');
          if (!await prepareNexiSandboxReceipt(db,org,request,orderId,Number(cents),config)) {
            return paymentHtml('Εκκρεμεί επιβεβαίωση είσπραξης',
              '<p>Η Nexi δεν έχει επιβεβαιώσει capture για αυτή τη δοκιμαστική παραγγελία και ποσό.</p>'+
              '<p>Αναφορά '+escapeHtml(orderId)+'.</p>');
          }
          return {org,orderId,config};
        }
        await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[orderId]);
        const automation=nexiSandboxAutomation();
        const notify=automation?.org===org && Boolean(testPaymentLinkConfig());
        const checkout=await startNexiSandboxCheckout(orderId,Number(cents),fetch,notify);
        if (notify) {
          if (!validNexiSandboxToken(checkout.securityToken)) {
            throw new CityAccessError(502,'Η Nexi δεν επέστρεψε το διακριτικό ειδοποιήσεων.');
          }
          await registerNexiSandboxAttempt(db,org,id,orderId,Number(cents),checkout.securityToken);
        }
        const amount=new Intl.NumberFormat('el-GR',{style:'currency',currency:'EUR'}).format(Number(cents)/100);
        return paymentHtml('Δοκιμαστικό checkout Nexi',
          '<p>Ποσό δοκιμής <strong>'+escapeHtml(amount)+'</strong>.</p>'+
          '<a href="'+escapeHtml(checkout.url)+'" rel="noreferrer">Άνοιγμα Nexi Sandbox</a>');
      }
      const document = await getFinancialDocument(db,org,id);
      if (!document) throw new CityAccessError(404,'Το έγγραφο δεν βρέθηκε.');
      const pdf = await persistDocumentPdf(db,org,document);
      return pdfResponse(pdf,document.kind);
    });
    if (resolved instanceof Response) return resolved;
    const delivery=await withCityTenant(user,resolved.org,'finance',(db,org)=>
      deliverNexiSandboxReceipt(db,org,resolved.orderId,resolved.config));
    return paymentHtml('Δοκιμαστική απόδειξη είσπραξης',
      '<p>Η Nexi επιβεβαίωσε την είσπραξη της δοκιμής.</p>'+
      '<p>'+(delivery.alreadySent?'Η απόδειξη είχε ήδη υποβληθεί προς αποστολή στο ':
        'Η απόδειξη PDF υποβλήθηκε προς αποστολή στο ')+escapeHtml(delivery.recipient)+'.</p>');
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

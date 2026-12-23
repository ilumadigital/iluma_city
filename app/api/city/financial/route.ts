import { NextResponse, type NextRequest } from 'next/server';
import { deleteFinancialRecord } from '@/lib/city-record-deletion';
import { depositChoices } from '@/lib/city-deposit-match';
import { financialAction } from '@/lib/city-financial-actions';
import { agreementViews, type AgreementView } from '@/lib/city-financial-types';
import { applyFinancialAction, previewAgreementProforma, readFinancialWorkspace } from '@/lib/city-financial-db';
import { pdfResponse, renderFinancialPdf } from '@/lib/city-financial-documents';
import { controlState } from '@/lib/city-automation';
import { financialDeliveryConfig, previewFinancialEmail, sendTestPaymentLink, testPaymentLinkConfig } from '@/lib/city-financial-mail';
import { readProformaRequest } from '@/lib/city-payment-links';
import { agreementInput, financialId, FinancialInputError } from '@/lib/city-financial-fields';
import { getVerifiedCityUserId } from '@/lib/city-session';
import { CityAccessError, withCityTenant } from '@/lib/city-tenant';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const json = (body: unknown, status=200) =>
  NextResponse.json(body,{status,headers:{'Cache-Control':'no-store'}});

function failure(error: unknown) {
  if (error instanceof CityAccessError) return json({error:error.message},error.status);
  if (error instanceof FinancialInputError) return json({error:error.message},400);
  if (error instanceof SyntaxError) return json({error:'Μη έγκυρα στοιχεία.'},400);
  return json({error:'Η οικονομική διαχείριση δεν είναι διαθέσιμη. Δοκίμασε ξανά.'},503);
}

function checkFeature() {
  if (process.env.CITY_CRM_ENABLED!=='true') throw new CityAccessError(503,'Η οικονομική διαχείριση είναι ανενεργή.');
}

async function verifiedUser(req: NextRequest) {
  const user = await getVerifiedCityUserId(req);
  if (!user) throw new CityAccessError(401,'Απαιτείται σύνδεση.');
  return user;
}

export async function GET(req: NextRequest) {
  try {
    checkFeature();
    const user = await verifiedUser(req);
    const raw = req.nextUrl.searchParams.get('client');
    const clientId = raw===null ? null : financialId(raw);
    if(clientId && req.nextUrl.searchParams.has('matchDeposit')){
      const suggestions=await withCityTenant(user,req.headers.get('x-city-organization-id'),'finance',
        (db,org)=>depositChoices({db,org,user,clientId}));
      return json(suggestions);
    }
    const offsetText = req.nextUrl.searchParams.get('offset')??'0';
    if (!/^\d{1,6}$/.test(offsetText)) throw new FinancialInputError('Μη έγκυρη σελίδα.');
    const view = req.nextUrl.searchParams.get('view') as AgreementView | null;
    if (view !== null && !agreementViews.includes(view)) throw new FinancialInputError('Μη έγκυρο φίλτρο συμφωνιών.');
    const query = req.nextUrl.searchParams.get('q')?.trim().slice(0,200) || '';
    const focus = req.nextUrl.searchParams.get('focus');
    const workspace=await withCityTenant(user,req.headers.get('x-city-organization-id'),'finance',
      async (db,org,role) => ({
        ...await readFinancialWorkspace(db,org,clientId,Number(offsetText),{view,query,focus:focus?financialId(focus):null}),
        canSendSms: role==='owner'||role==='admin',
      }));
    return json({...workspace,testPaymentLinkRecipient:testPaymentLinkConfig()?.recipient??null});
  } catch (error) {
    return failure(error);
  }
}

async function readAction(req: NextRequest) {
  if (req.headers.get('origin')!==process.env.BETTER_AUTH_URL) throw new CityAccessError(403,'Μη έγκυρη προέλευση.');
  if (req.headers.get('content-type')?.split(';',1)[0].trim()!=='application/json')
    throw new CityAccessError(415,'Απαιτούνται στοιχεία JSON.');
  if (!req.body) throw new FinancialInputError('Λείπουν τα στοιχεία.');
  const reader = req.body.getReader();
  const maxBytes = 512 * 1024;
  const decoder = new TextDecoder('utf-8',{fatal:true});
  let bytes = 0;
  let body = '';
  try {
    while (true) {
      const {done,value} = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes>maxBytes) {
        await reader.cancel();
        throw new CityAccessError(413,'Το αίτημα είναι πολύ μεγάλο.');
      }
      body += decoder.decode(value,{stream:true});
    }
    body += decoder.decode();
  } catch (error) {
    if (error instanceof TypeError) throw new FinancialInputError('Μη έγκυρη κωδικοποίηση.');
    throw error;
  } finally {
    reader.releaseLock();
  }
  return JSON.parse(body) as unknown;
}

export async function POST(req: NextRequest) {
  try {
    checkFeature();
    const user = await verifiedUser(req);
    const payload = await readAction(req);
    const format = req.nextUrl.searchParams.get('preview');
    if (format==='pdf'||format==='email') {
      const input=agreementInput(payload);
      const {document,recipient}=await withCityTenant(user,req.headers.get('x-city-organization-id'),'finance',
        (db,org)=>previewAgreementProforma(db,org,user,input));
      return format==='pdf' ? pdfResponse(await renderFinancialPdf(document),document.kind,true)
        : json(previewFinancialEmail(document,recipient,false,'agreement'));
    }
    const key = financialId(req.headers.get('idempotency-key'));
    if (req.nextUrl.searchParams.get('delivery')==='test-payment-link') {
      const config=testPaymentLinkConfig();
      if (!config) throw new CityAccessError(409,'Η αποστολή δοκιμαστικού συνδέσμου δεν είναι ενεργή.');
      const documentId=financialId((payload as {documentId?:unknown}|null)?.documentId);
      const organizationId=await withCityTenant(user,req.headers.get('x-city-organization-id'),'finance',async (db,org)=>{
        const payment=await readProformaRequest(db,org,documentId);
        if (!payment || payment.kind!=='proforma') throw new CityAccessError(404,'Το προτιμολόγιο δεν βρέθηκε.');
        if (BigInt(payment.paidCents)>=BigInt(payment.snapshot.amountCents)) {
          throw new CityAccessError(409,'Το αίτημα έχει εξοφληθεί.');
        }
        return org;
      });
      const result=await sendTestPaymentLink(organizationId,documentId,key,config);
      if (!result.ok) throw new CityAccessError(502,'Δεν επιβεβαιώθηκε η αποστολή του δοκιμαστικού email.');
      return json({recipient:config.recipient});
    }
    if (payload && typeof payload==='object' && 'action' in payload && payload.action==='deleteRecord') {
      await withCityTenant(user,req.headers.get('x-city-organization-id'),'finance',
        (db,org)=>deleteFinancialRecord(db,org,payload));
      return json({deleted:true});
    }
    const action = financialAction(payload);
    const result = await withCityTenant(user,req.headers.get('x-city-organization-id'),'finance',
      async (db,org) => {
        if (action.action==='email_installment') {
          const config=financialDeliveryConfig();
          if (!config || config.mode==='test' || process.env.CITY_FINANCIAL_AUTOMATIONS_PAUSED==='true' || (await controlState(db,org)).paused)
            throw new CityAccessError(409,'Η αποστολή email είναι ανενεργή ή σε παύση.');
        }
        return applyFinancialAction(db,org,user,key,action);
      });
    return json({result});
  } catch (error) {
    return failure(error);
  }
}

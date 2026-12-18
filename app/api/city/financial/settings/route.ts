import { NextResponse, type NextRequest } from 'next/server';
import { type FinancialDocument, documentSettingsInput, pdfResponse, readDocumentSettings, renderFinancialPdf } from '@/lib/city-financial-documents';
import { FinancialInputError } from '@/lib/city-financial-fields';
import { financialDeliveryConfig, previewFinancialEmail } from '@/lib/city-financial-mail';
import { paymentPortalConfig } from '@/lib/city-payment-links';
import { getVerifiedCityUserId } from '@/lib/city-session';
import { CityAccessError, withCityTenant } from '@/lib/city-tenant';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const json = (body:unknown,status=200)=>NextResponse.json(body,{status,headers:{'Cache-Control':'no-store'}});

function failure(issue:unknown) {
  if (issue instanceof CityAccessError) return json({error:issue.message},issue.status);
  if (issue instanceof FinancialInputError) return json({error:issue.message},400);
  if (issue instanceof SyntaxError)
    return json({error:'Έλεγξε τα στοιχεία του προτύπου.'},400);
  return json({error:'Οι ρυθμίσεις εγγράφων δεν είναι διαθέσιμες.'},503);
}

async function user(req:NextRequest) {
  if (process.env.CITY_CRM_ENABLED!=='true') throw new CityAccessError(503,'Η οικονομική διαχείριση είναι ανενεργή.');
  const result = await getVerifiedCityUserId(req);
  if (!result) throw new CityAccessError(401,'Απαιτείται σύνδεση.');
  return result;
}

function checkAdmin(role:string) {
  if (role!=='owner'&&role!=='admin') throw new CityAccessError(403,'Απαιτείται ρόλος Owner ή Admin.');
}

export async function GET(req:NextRequest) {
  try {
    const actor = await user(req);
    return await withCityTenant(actor,req.headers.get('x-city-organization-id'),'finance',async (db,org,role)=>{
      checkAdmin(role);
      return json({...await readDocumentSettings(db,org),
        emailMode:financialDeliveryConfig()?.mode??'disabled',portalEnabled:paymentPortalConfig()?.org===org});
    });
  } catch (issue) { return failure(issue); }
}

export async function POST(req:NextRequest) {
  try {
    const actor = await user(req);
    if (req.headers.get('origin')!==process.env.BETTER_AUTH_URL) throw new CityAccessError(403,'Μη έγκυρη προέλευση.');
    if (req.headers.get('content-type')?.split(';',1)[0].trim()!=='application/json')
      throw new CityAccessError(415,'Απαιτούνται στοιχεία JSON.');
    const length = req.headers.get('content-length');
    if (!length||!/^[0-9]{1,5}$/.test(length)||Number(length)>24576) throw new CityAccessError(413,'Το αίτημα είναι πολύ μεγάλο.');
    const body = await req.json();
    if (!body||typeof body!=='object'||Array.isArray(body)) throw new FinancialInputError('Μη έγκυρο πρότυπο.');
    return await withCityTenant(actor,req.headers.get('x-city-organization-id'),'finance',async (db,org,role)=>{
      checkAdmin(role);
      if (body.intent==='preview') {
        const {configuration:current}=await readDocumentSettings(db,org);
        const configuration=documentSettingsInput(body,current);
        const kind = body.kind==='collection_receipt'||body.kind==='mailReceipt'?'collection_receipt':'proforma';
        const now = new Date();
        const sample:FinancialDocument = {id:'preview',kind,number:'ΔΕΙΓΜΑ',pdf:null,snapshot:{
          clientName:'Δείγμα Πελάτη',clientDetails:'Αθήνα',projectTitle:'Δείγμα έργου',itemLabel:'Προκαταβολή',
          itemDescription:'Δημιουργία εταιρικής ιστοσελίδας',dueOn:null,
          receivedOn:kind==='collection_receipt'?now.toISOString().slice(0,10):null,
          method:kind==='collection_receipt'?'bank_transfer':null,transactionReference:null,
          currency:'EUR',amountCents:'120000',netCents:null,vatCents:null,
          issuedAt:now.toISOString(),settingsVersion:0,settings:configuration
        }};
        if(['mailAgreement','mailRequest','mailReceipt','mailReminder','mailDomain','mailHosting','mailMonthly'].includes(body.kind)){
          const {subject,text,html}=previewFinancialEmail(sample,null,body.kind==='mailReminder',body.kind==='mailAgreement'?'agreement':body.kind==='mailDomain'?'domain':body.kind==='mailHosting'?'hosting':body.kind==='mailMonthly'?'recurring':undefined);
          return json({subject,text,html});
        }
        return pdfResponse(await renderFinancialPdf(sample),kind,true);
      }
      if (body.intent!=='save' || !Number.isInteger(body.version) || body.version<0)
        throw new FinancialInputError('Μη έγκυρη έκδοση.');
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[org+':financial:settings']);
      const current = await readDocumentSettings(db,org);
      if (current.version!==body.version) throw new CityAccessError(409,'Το πρότυπο ενημερώθηκε. Ανανέωσε τη σελίδα.');
      const configuration=documentSettingsInput(body,current.configuration);
      const {rows:[result]} = await db.query<{version:number}>(`
        INSERT INTO city_crm.financial_document_settings (organization_id,configuration)
        VALUES ($1,$2) ON CONFLICT (organization_id) DO UPDATE
        SET configuration=EXCLUDED.configuration,version=financial_document_settings.version+1 RETURNING version
      `,[org,JSON.stringify(configuration)]);
      return json({...result,configuration});
    });
  } catch (issue) { return failure(issue); }
}

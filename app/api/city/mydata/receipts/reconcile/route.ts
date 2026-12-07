import { NextResponse, type NextRequest } from 'next/server';
import { financialAmount, financialId, financialText, FinancialInputError } from '@/lib/city-financial-fields';
import { availableInvoicePayments, recordInvoiceAllocation, unlinkInvoiceAllocation } from '@/lib/city-invoice-reconciliation';
import { readInvoiceReceipts, verifyReceiptToken } from '@/lib/city-invoice-receipts';
import { getVerifiedCityUserId } from '@/lib/city-session';
import { CityAccessError, withCityTenant } from '@/lib/city-tenant';

export const runtime='nodejs';
const json=(value:unknown,status=200)=>NextResponse.json(value,{status,headers:{'Cache-Control':'no-store'}});

export async function POST(req:NextRequest) {
  try {
    if (process.env.CITY_CRM_ENABLED!=='true') throw new CityAccessError(503,'Η οικονομική διαχείριση είναι ανενεργή.');
    const user=await getVerifiedCityUserId(req);
    if (!user) throw new CityAccessError(401,'Απαιτείται σύνδεση.');
    if (req.headers.get('origin')!==process.env.BETTER_AUTH_URL) throw new CityAccessError(403,'Μη έγκυρη προέλευση.');
    const length=req.headers.get('content-length');
    if (!length||!/^[0-9]{1,4}$/.test(length)||Number(length)>4096) throw new CityAccessError(413,'Το αίτημα είναι πολύ μεγάλο.');
    if (req.headers.get('content-type')?.split(';',1)[0].trim()!=='application/json')
      throw new CityAccessError(415,'Απαιτούνται στοιχεία JSON.');
    const data=await req.json();
    if (!data||typeof data.mark!=='string'||!/^[1-9]\d{0,19}$/.test(data.mark)||
        !['list','link','unlink'].includes(data.action)) throw new FinancialInputError('Μη έγκυρα στοιχεία αντιστοίχισης.');

    return await withCityTenant(user,req.headers.get('x-city-organization-id'),'write',async (db,org,role)=>{
      if (role!=='owner'&&role!=='admin') throw new CityAccessError(403,'Απαιτείται ρόλος Owner ή Admin.');
      if (data.action==='unlink') {
        await unlinkInvoiceAllocation(db,org,user,data.mark,financialId(data.id),financialText(data.reason,1000,'Αιτιολογία',true));
      } else {
        const claim=typeof data.token==='string'?verifyReceiptToken(org,user,data.token):null;
        if (!claim||claim.mark!==data.mark)
          throw new CityAccessError(409,'Η προεπισκόπηση έληξε. Ανανέωσε το παραστατικό.');
        if (data.action==='list') return json({payments:await availableInvoicePayments(db,org,claim)});
        await recordInvoiceAllocation(db,org,user,claim,financialId(data.id),financialId(data.paymentId),financialAmount(data.amount,'Αντιστοίχιση'));
      }
      const entries=(await readInvoiceReceipts(db,org,[data.mark])).map(({id,cents,received_on,voided,batch_id,financial_payment_id})=>
        ({id,cents,received_on,voided,batch_id,financial_payment_id}));
      return json({entries});
    });
  } catch (issue) {
    if (issue instanceof CityAccessError) return json({error:issue.message},issue.status);
    if (issue instanceof FinancialInputError) return json({error:issue.message},400);
    if (issue instanceof SyntaxError) return json({error:'Μη έγκυρα στοιχεία.'},400);
    return json({error:'Η αντιστοίχιση δεν ολοκληρώθηκε.'},503);
  }
}

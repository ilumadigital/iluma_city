import { NextResponse, type NextRequest } from 'next/server';
import { getVerifiedCityUserId } from '@/lib/city-session';
import { CityAccessError, withCityTenant } from '@/lib/city-tenant';
import { assertReceiptIdentity, readInvoiceReceipts, verifyReceiptToken } from '@/lib/city-invoice-receipts';
import { isReceiptDate, receiptCents, receivedCents } from '@/lib/city-receipt-amounts';

export const runtime='nodejs';
const json=(value:unknown,status=200)=>NextResponse.json(value,{status,headers:{'Cache-Control':'no-store'}});
const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export async function POST(req:NextRequest) {
  if (process.env.CITY_CRM_ENABLED!=='true') return json({error:'Η καταχώριση εισπράξεων είναι ανενεργή.'},503);
  try {
    const user=await getVerifiedCityUserId(req);
    if (!user) return json({error:'Απαιτείται σύνδεση.'},401);
    if (req.headers.get('origin')!==process.env.BETTER_AUTH_URL) return json({error:'Μη έγκυρο αίτημα.'},403);
    if (req.headers.get('content-type')?.split(';',1)[0].trim()!=='application/json')
      return json({error:'Μη έγκυρο αίτημα.'},415);
    if (Number(req.headers.get('content-length'))>4096) return json({error:'Μη έγκυρο αίτημα.'},413);
    const payload=await req.json();
    const {id:rawId,mark,token,amount,receivedOn,action}=payload??{};
    if (typeof rawId!=='string' || !uuid.test(rawId) || typeof mark!=='string' ||
        !/^[1-9]\d{0,19}$/.test(mark) || (action!=='record' && action!=='void'))
      return json({error:'Μη έγκυρο αίτημα.'},400);
    const id=rawId.toLowerCase();
    const cents=typeof amount==='string' && amount.length<=20 ? receiptCents(amount) : null;
    if (action==='record' && (typeof token!=='string' || token.length>1024 ||
        !cents || !isReceiptDate(receivedOn)))
      return json({error:'Συμπλήρωσε θετικό ποσό και έγκυρη ημερομηνία.'},400);

    return await withCityTenant(user,req.headers.get('x-city-organization-id'),'write',async (db,org,role)=>{
      if (role!=='owner' && role!=='admin') throw new CityAccessError(403,'Απαιτείται πρόσβαση Owner/Admin.');
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[org+':receipt:'+mark]);
      const {rows:[existing]}=await db.query<{invoice_mark:string;amount_cents:string;received_on:string}>(
        'SELECT invoice_mark,amount_cents::text,received_on::text FROM city_crm.invoice_receipts WHERE organization_id=$1 AND id=$2',
        [org,id]
      );
      if (existing && existing.invoice_mark!==mark) throw new CityAccessError(409,'Λανθασμένο παραστατικό.');
      if (action==='void' && !existing) throw new CityAccessError(404,'Η είσπραξη δεν βρέθηκε.');
      const claim=action==='record'&&!existing ? verifyReceiptToken(org,user,token) : null;
      if (!existing && claim?.mark!==mark)
        throw new CityAccessError(409,'Η προεπισκόπηση έληξε. Ανανέωσε τα παραστατικά και δοκίμασε ξανά.');
      const entries=await readInvoiceReceipts(db,org,[mark]);
      const entry=entries.find(row=>row.id===id);
      if (action==='void') {
        if (entry?.batch_id) throw new CityAccessError(409,'Η κοινή είσπραξη ακυρώνεται συνολικά.');
        await db.query(
          'UPDATE city_crm.invoice_receipts SET voided_at=now(),voided_by=$3 WHERE organization_id=$1 AND id=$2 AND voided_at IS NULL',
          [org,id,user]
        );
      } else if (entry) {
        if (entry.cents!==String(cents) || entry.received_on!==receivedOn)
          throw new CityAccessError(409,'Η ίδια αίτηση έχει ήδη καταχωριστεί με άλλα στοιχεία.');
      } else {
        if (!claim || !cents) throw new CityAccessError(409,'Η καταχώριση δεν είναι πλέον διαθέσιμη.');
        await assertReceiptIdentity(db,org,claim);
        if (receivedCents(entries)+cents>BigInt(claim.grossCents))
          throw new CityAccessError(409,'Το ποσό υπερβαίνει το διαθέσιμο υπόλοιπο. Ανανέωσε τα παραστατικά.');
        await db.query(
          'INSERT INTO city_crm.invoice_receipts (organization_id,id,client_id,invoice_mark,amount_cents,received_on,created_by) ' +
          'VALUES ($1,$2,$3,$4,$5,$6,$7)',
          [org,id,claim.clientId,mark,String(cents),receivedOn,user]
        );
      }
      const updated=await readInvoiceReceipts(db,org,[mark]);
      return json({entries:updated.map(({id,cents,received_on,voided,batch_id,financial_payment_id})=>({id,cents,received_on,voided,batch_id,financial_payment_id}))});
    });
  } catch(error) {
    if (error instanceof CityAccessError) return json({error:error.message},error.status);
    if (error instanceof SyntaxError) return json({error:'Μη έγκυρο αίτημα.'},400);
    return json({error:'Η καταχώριση δεν ολοκληρώθηκε. Δοκίμασε ξανά.'},503);
  }
}

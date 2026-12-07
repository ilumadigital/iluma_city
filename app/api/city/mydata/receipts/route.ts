import { NextResponse, type NextRequest } from 'next/server';
import { getVerifiedCityUserId } from '@/lib/city-session';
import { CityAccessError, withCityTenant } from '@/lib/city-tenant';
import { readInvoiceReceipts, verifyReceiptToken } from '@/lib/city-invoice-receipts';
import { receiptCents, receivedCents } from '@/lib/city-receipt-amounts';
import { decryptMydataCredentials } from '@/lib/city-settings-crypto';

export const runtime='nodejs';
const json=(value:unknown,status=200)=>NextResponse.json(value,{status,headers:{'Cache-Control':'no-store'}});
const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

function isDate(value: unknown): value is string {
  if (typeof value!=='string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false;
  const date = new Date(value+'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10)===value;
}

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
    const {id,mark,token,amount,receivedOn,action}=payload??{};
    if (typeof id!=='string' || !uuid.test(id) || typeof mark!=='string' ||
        !/^[1-9]\d{0,19}$/.test(mark) || (action!=='record' && action!=='void'))
      return json({error:'Μη έγκυρο αίτημα.'},400);
    const cents=typeof amount==='string' && amount.length<=20 ? receiptCents(amount) : null;
    if (action==='record' && (typeof token!=='string' || token.length>1024 ||
        !cents || !isDate(receivedOn)))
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
        await db.query(
          'UPDATE city_crm.invoice_receipts SET voided_at=now(),voided_by=$3 WHERE organization_id=$1 AND id=$2 AND voided_at IS NULL',
          [org,id,user]
        );
      } else if (entry) {
        if (entry.cents!==String(cents) || entry.received_on!==receivedOn)
          throw new CityAccessError(409,'Η ίδια αίτηση έχει ήδη καταχωριστεί με άλλα στοιχεία.');
      } else {
        if (!claim || !cents) throw new CityAccessError(409,'Η καταχώριση δεν είναι πλέον διαθέσιμη.');
        const {rows:[current]}=await db.query<{encrypted_payload:string}>(
          "SELECT encrypted_payload FROM city_crm.integration_credentials WHERE organization_id=$1 AND provider='mydata'",
          [org]
        );
        if (!current || decryptMydataCredentials(org,current.encrypted_payload).issuerVat!==claim.issuer)
          throw new CityAccessError(409,'Άλλαξε το ΑΦΜ εκδότη. Ανανέωσε τα παραστατικά.');
        const customer=await db.query(
          'SELECT 1 FROM city_crm.client_billing_profiles b JOIN city_crm.clients c ON ' +
          'c.organization_id=b.organization_id AND c.id=b.client_id WHERE b.organization_id=$1 AND ' +
          'b.client_id=$2 AND b.vat_country=$3 AND b.vat_number=$4 AND c.deleted_at IS NULL',
          [org,claim.clientId,claim.country,claim.vat]
        );
        if (!customer.rowCount) throw new CityAccessError(409,'Ο πελάτης ή το ΑΦΜ τιμολόγησης άλλαξε.');
        if (receivedCents(entries)+cents>BigInt(claim.grossCents))
          throw new CityAccessError(409,'Το ποσό υπερβαίνει το διαθέσιμο υπόλοιπο. Ανανέωσε τα παραστατικά.');
        await db.query(
          'INSERT INTO city_crm.invoice_receipts (organization_id,id,client_id,invoice_mark,amount_cents,received_on,created_by) ' +
          'VALUES ($1,$2,$3,$4,$5,$6,$7)',
          [org,id,claim.clientId,mark,String(cents),receivedOn,user]
        );
      }
      const updated=await readInvoiceReceipts(db,org,[mark]);
      return json({entries:updated.map(({id,cents,received_on,voided})=>({id,cents,received_on,voided}))});
    });
  } catch(error) {
    if (error instanceof CityAccessError) return json({error:error.message},error.status);
    if (error instanceof SyntaxError) return json({error:'Μη έγκυρο αίτημα.'},400);
    return json({error:'Η καταχώριση δεν ολοκληρώθηκε. Δοκίμασε ξανά.'},503);
  }
}

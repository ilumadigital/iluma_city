import { randomUUID } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { getVerifiedCityUserId } from '@/lib/city-session';
import { CityAccessError, withCityTenant } from '@/lib/city-tenant';
import { assertReceiptIdentity, readInvoiceReceipts, verifyReceiptToken } from '@/lib/city-invoice-receipts';
import { isReceiptDate, receiptCents, receivedCents, type InvoiceReceipt } from '@/lib/city-receipt-amounts';

export const runtime='nodejs';
const json=(value:unknown,status=200)=>NextResponse.json(value,{status,headers:{'Cache-Control':'no-store'}});
const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const markFormat=/^[1-9]\d{0,19}$/;

function readAllocations(value: unknown) {
  if (!Array.isArray(value) || value.length<2 || value.length>20) return null;
  const rows=new Map<string,{cents:bigint;token:string}>();
  for (const row of value) {
    if (!row || typeof row.mark!=='string' || !markFormat.test(row.mark) || rows.has(row.mark) ||
        typeof row.token!=='string' || row.token.length>1024 || typeof row.amount!=='string' || row.amount.length>20)
      return null;
    const cents=receiptCents(row.amount);
    if (!cents) return null;
    rows.set(row.mark,{cents,token:row.token});
  }
  return rows;
}

export async function POST(req:NextRequest) {
  if (process.env.CITY_CRM_ENABLED!=='true') return json({error:'Η καταχώριση εισπράξεων είναι ανενεργή.'},503);
  try {
    const user=await getVerifiedCityUserId(req);
    if (!user) return json({error:'Απαιτείται σύνδεση.'},401);
    if (req.headers.get('origin')!==process.env.BETTER_AUTH_URL) return json({error:'Μη έγκυρο αίτημα.'},403);
    if (req.headers.get('content-type')?.split(';',1)[0].trim()!=='application/json')
      return json({error:'Μη έγκυρο αίτημα.'},415);
    if (Number(req.headers.get('content-length'))>24576) return json({error:'Μη έγκυρο αίτημα.'},413);
    const {id:rawId,action,amount,receivedOn,allocations}=await req.json()??{};
    if (typeof rawId!=='string' || !uuid.test(rawId) || (action!=='record' && action!=='void'))
      return json({error:'Μη έγκυρο αίτημα.'},400);
    const id=rawId.toLowerCase();
    const rows=action==='record' ? readAllocations(allocations) : null;
    if (action==='record') {
      const total=typeof amount==='string' && amount.length<=20 ? receiptCents(amount) : null;
      if (!rows || !total || !isReceiptDate(receivedOn) ||
          [...rows.values()].reduce((sum,item)=>sum+item.cents,BigInt(0))!==total)
        return json({error:'Τα ποσά των τιμολογίων πρέπει να συμφωνούν με το ποσό της είσπραξης.'},400);
    }

    return await withCityTenant(user,req.headers.get('x-city-organization-id'),'write',async(db,org,role)=>{
      if (role!=='owner' && role!=='admin') throw new CityAccessError(403,'Απαιτείται πρόσβαση Owner/Admin.');
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[org+':receipt-batch:'+id]);
      const {rows:previous}=await db.query<{invoice_mark:string;amount_cents:string;received_on:string}>(
        'SELECT invoice_mark,amount_cents::text,received_on::text FROM city_crm.invoice_receipts ' +
        'WHERE organization_id=$1 AND batch_id=$2',[org,id]
      );
      if (action==='void' && !previous.length) throw new CityAccessError(404,'Η κοινή είσπραξη δεν βρέθηκε.');
      if (rows && previous.length && (previous.length!==rows.size || previous.some(entry=>
          String(rows.get(entry.invoice_mark)?.cents)!==entry.amount_cents || entry.received_on!==receivedOn)))
        throw new CityAccessError(409,'Η ίδια αίτηση έχει ήδη καταχωριστεί με άλλα στοιχεία.');
      const marks=(previous.length?previous.map(entry=>entry.invoice_mark):[...rows!.keys()]).sort();
      for (const mark of marks)
        await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[org+':receipt:'+mark]);
      if (action==='void') {
        await db.query(
          'UPDATE city_crm.invoice_receipts SET voided_at=now(),voided_by=$3 WHERE organization_id=$1 AND batch_id=$2 AND voided_at IS NULL',
          [org,id,user]
        );
      } else if (!previous.length && rows) {
        const claims=[...rows].map(([mark,value])=>({mark,...value,claim:verifyReceiptToken(org,user,value.token)}));
        const first=claims[0].claim;
        if (!first || claims.some(({mark,claim})=>!claim || claim.mark!==mark || claim.clientId!==first.clientId ||
            claim.archiveAt!==first.archiveAt || claim.country!==first.country || claim.vat!==first.vat || claim.issuer!==first.issuer))
          throw new CityAccessError(409,'Επίλεξε τιμολόγια του ίδιου πελάτη από την τρέχουσα προβολή.');
        await assertReceiptIdentity(db,org,first);
        const entries=await readInvoiceReceipts(db,org,marks);
        const byMark=new Map<string,InvoiceReceipt[]>();
        for (const entry of entries) {
          const current=byMark.get(entry.invoice_mark)??[];
          current.push(entry);byMark.set(entry.invoice_mark,current);
        }
        for (const {mark,cents,claim} of claims) {
          if (receivedCents(byMark.get(mark)??[])+cents>BigInt(claim!.grossCents))
            throw new CityAccessError(409,'Άλλαξε το υπόλοιπο ενός τιμολογίου. Ανανέωσε και έλεγξε ξανά την κατανομή.');
          await db.query(
            'INSERT INTO city_crm.invoice_receipts (organization_id,id,client_id,invoice_mark,amount_cents,received_on,created_by,batch_id) ' +
            'VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',[org,randomUUID(),first.clientId,mark,String(cents),receivedOn,user,id]
          );
        }
      }
      const entries:Record<string,InvoiceReceipt[]> = {};
      for (const {invoice_mark,client_id,...entry} of await readInvoiceReceipts(db,org,marks)) {
        (entries[invoice_mark]??=[]).push(entry);
      }
      return json({entries});
    });
  } catch(error) {
    if (error instanceof CityAccessError) return json({error:error.message},error.status);
    if (error instanceof SyntaxError) return json({error:'Μη έγκυρο αίτημα.'},400);
    return json({error:'Η κοινή είσπραξη δεν ολοκληρώθηκε. Δοκίμασε ξανά.'},503);
  }
}

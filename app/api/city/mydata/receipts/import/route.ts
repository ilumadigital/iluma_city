import { createHash } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { getVerifiedCityUserId } from '@/lib/city-session';
import { CityAccessError, withCityTenant } from '@/lib/city-tenant';
import { assertReceiptIdentity, readInvoiceReceipts, verifyReceiptToken } from '@/lib/city-invoice-receipts';
import { isReceiptDate, receiptCents, receivedCents } from '@/lib/city-receipt-amounts';
import { MAX_RECEIPT_IMPORT_ROWS, type ReceiptImportResult } from '@/lib/city-receipt-import';

export const runtime='nodejs';
const json=(value:unknown,status=200)=>NextResponse.json(value,{status,headers:{'Cache-Control':'no-store'}});

function importRows(raw:unknown) {
  if (!Array.isArray(raw)||!raw.length||raw.length>MAX_RECEIPT_IMPORT_ROWS) return null;
  const lines=new Set<number>();
  const rows=[];
  for (const row of raw) {
    if (!row || !Number.isSafeInteger(row.line) || row.line<2 || lines.has(row.line) ||
        typeof row.mark!=='string' || !/^[1-9]\d{0,19}$/.test(row.mark) ||
        typeof row.amount!=='string' || row.amount.length>20 || !isReceiptDate(row.receivedOn) ||
        typeof row.reference!=='string' || row.reference.length>100 ||
        typeof row.token!=='string' || row.token.length>1024) return null;
    const cents=receiptCents(row.amount);
    if (!cents) return null;
    lines.add(row.line);
    rows.push({line:row.line as number,mark:row.mark as string,cents,receivedOn:row.receivedOn,
      reference:row.reference as string,token:row.token as string});
  }
  return rows;
}

function identifier(org:string,row:NonNullable<ReturnType<typeof importRows>>[number]) {
  const reference=row.reference.normalize('NFC').trim().toUpperCase();
  const key=reference ? ['reference',reference] : ['values',row.receivedOn,String(row.cents)];
  const hex=createHash('sha256').update(JSON.stringify(['city-receipt-import:v1',org,row.mark,key])).digest('hex');
  return [hex.slice(0,8),hex.slice(8,12),'8'+hex.slice(13,16),'a'+hex.slice(17,20),hex.slice(20,32)].join('-');
}

export async function POST(req:NextRequest) {
  if (process.env.CITY_CRM_ENABLED!=='true') return json({error:'Η εισαγωγή εισπράξεων είναι ανενεργή.'},503);
  try {
    const user=await getVerifiedCityUserId(req);
    if (!user) return json({error:'Απαιτείται σύνδεση.'},401);
    if (req.headers.get('origin')!==process.env.BETTER_AUTH_URL) return json({error:'Μη έγκυρο αίτημα.'},403);
    if (req.headers.get('content-type')?.split(';',1)[0].trim()!=='application/json')
      return json({error:'Μη έγκυρο αίτημα.'},415);
    const limit=150_000;
    if (Number(req.headers.get('content-length'))>limit) return json({error:'Το αρχείο είναι πολύ μεγάλο.'},413);
    const body=await req.text();
    if (Buffer.byteLength(body)>limit) return json({error:'Το αρχείο είναι πολύ μεγάλο.'},413);
    const {action,rows:input}=JSON.parse(body)??{};
    const rows=importRows(input);
    if (!rows || (action!=='preview'&&action!=='apply')) return json({error:'Μη έγκυρες γραμμές εισπράξεων.'},400);
    const apply=action==='apply';

    return await withCityTenant(user,req.headers.get('x-city-organization-id'),apply?'write':'read',async(db,org,role)=>{
      if (role!=='owner'&&role!=='admin') throw new CityAccessError(403,'Απαιτείται πρόσβαση Owner/Admin.');
      const marks=[...new Set(rows.map(row=>row.mark))].sort();
      if (apply) for (const mark of marks)
        await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[org+':receipt:'+mark]);
      const existing=await readInvoiceReceipts(db,org,marks);
      const byId=new Map(existing.map(entry=>[entry.id,entry]));
      const byMark=new Map<string,typeof existing>();
      for (const entry of existing) {
        const group=byMark.get(entry.invoice_mark)??[];
        group.push(entry);byMark.set(entry.invoice_mark,group);
      }
      const seen=new Set<string>();
      const usedByMark=new Map<string,bigint>();
      const identities=new Set<string>();
      const results:ReceiptImportResult[]=[];
      let imported=0;
      for (const row of rows) {
        const id=identifier(org,row);
        const mark=row.mark;
        const previous=byId.get(id);
        const entries=byMark.get(mark)??[];
        let status:ReceiptImportResult['status']='review';
        let message='';
        if (previous) {
          if (previous.received_on!==row.receivedOn||previous.cents!==String(row.cents))
            message='Η αναφορά χρησιμοποιήθηκε με άλλα στοιχεία.';
          else {
            status='already';
            message=previous.voided?'Υπάρχει ακυρωμένη εισαγωγή.':'Έχει ήδη εισαχθεί.';
          }
        } else if (seen.has(id)) {
          message='Επαναλαμβανόμενη γραμμή στο αρχείο.';
        } else if (entries.some(entry=>!entry.voided && entry.received_on===row.receivedOn && entry.cents===String(row.cents))) {
          message='Υπάρχει είσπραξη ίδιου ποσού και ημερομηνίας. Έλεγξε το ιστορικό.';
        } else {
          const claim=row.token ? verifyReceiptToken(org,user,row.token) : null;
          if (!claim || claim.mark!==mark) message='Το ΜΑΡΚ δεν είναι διαθέσιμο για εισαγωγή στην τρέχουσα περίοδο.';
          else {
            const used=usedByMark.get(mark)??receivedCents(entries);
            if (used+row.cents>BigInt(claim.grossCents)) {
              message='Το ποσό υπερβαίνει το διαθέσιμο υπόλοιπο.';
            } else {
              const identity=JSON.stringify([claim.clientId,claim.country,claim.vat,claim.issuer,claim.archiveAt]);
              if (!identities.has(identity)) {
                await assertReceiptIdentity(db,org,claim);
                identities.add(identity);
              }
              usedByMark.set(mark,used+row.cents);
              status='ready';
              message='Έτοιμη προς εισαγωγή.';
              if (apply) {
                await db.query(
                  'INSERT INTO city_crm.invoice_receipts (organization_id,id,client_id,invoice_mark,amount_cents,received_on,created_by) ' +
                  'VALUES ($1,$2,$3,$4,$5,$6,$7)',
                  [org,id,claim.clientId,mark,String(row.cents),row.receivedOn,user]
                );
                imported++;
              }
            }
          }
        }
        seen.add(id);
        results.push({line:row.line,status,message});
      }
      if (apply&&results.some(row=>row.status==='review'))
        throw new CityAccessError(409,'Κάποια στοιχεία άλλαξαν. Κάνε νέα προεπισκόπηση πριν την εισαγωγή.');
      return json({results,imported});
    });
  } catch(error) {
    if (error instanceof CityAccessError) return json({error:error.message},error.status);
    if (error instanceof SyntaxError) return json({error:'Μη έγκυρο αίτημα.'},400);
    return json({error:'Η εισαγωγή δεν ολοκληρώθηκε. Δοκίμασε ξανά.'},503);
  }
}

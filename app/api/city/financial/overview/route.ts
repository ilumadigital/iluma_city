import {collectionHold} from '@/lib/city-financial-holds';
import { costReport,readReport } from '@/lib/city-financial-reports';
import { NextResponse, type NextRequest } from 'next/server';
import { readFinancialOverview } from '@/lib/city-financial-overview';
import { isReceiptDate } from '@/lib/city-receipt-amounts';
import { getVerifiedCityUserId } from '@/lib/city-session';
import { CityAccessError, withCityTenant } from '@/lib/city-tenant';

export const runtime='nodejs';
export const dynamic='force-dynamic';
const json=(body:unknown,status=200)=>NextResponse.json(body,{status,headers:{'Cache-Control':'no-store'}});

export async function GET(req:NextRequest) {
  try {
    if (process.env.CITY_CRM_ENABLED!=='true') throw new CityAccessError(503,'Η οικονομική διαχείριση είναι ανενεργή.');
    const actor=await getVerifiedCityUserId(req);
    if (!actor) throw new CityAccessError(401,'Απαιτείται σύνδεση.');
    const params=req.nextUrl.searchParams;
    const mode=params.get('report');
    if(mode!==null){
      const offset=params.get('offset')??'0',year=params.get('year')??'';
      if((mode!=='year'&&mode!=='remaining')||!/^\d{1,6}$/.test(offset)||!/^(19|20)\d{2}$/.test(year))
        throw new CityAccessError(400,'Μη έγκυρη αναφορά.');
      return json(await withCityTenant(actor,req.headers.get('x-city-organization-id'),'finance',
        async (db,org)=>({...await readReport(db,org,mode,Number(year),Number(offset),params.get('overdue')==='1',params.get('held')==='1'),...(mode==='year'?await costReport(db,org,Number(year)):{})})));
    }
    const days=params.get('days')??'30';
    const range=params.get('range')??'list';
    const date=params.get('date');
    if (!['7','30','60','90','365'].includes(days) ||
        (range!=='list'&&range!=='day'&&range!=='week'&&range!=='month') ||
        (date!==null&&!isReceiptDate(date))) throw new CityAccessError(400,'Μη έγκυρο διάστημα.');
    return json(await withCityTenant(actor,req.headers.get('x-city-organization-id'),'finance',
      (db,org)=>readFinancialOverview(db,org,Number(days),range,date)));
  } catch (issue) {
    if (issue instanceof CityAccessError) return json({error:issue.message},issue.status);
    return json({error:'Η οικονομική επισκόπηση δεν είναι διαθέσιμη.'},503);
  }
}

import {financialId,financialText,financialAmount,financialDate,financialCurrency,FinancialInputError} from '@/lib/city-financial-fields';
export async function POST(req:NextRequest){
 try{
  if(process.env.CITY_CRM_ENABLED!=='true'||req.headers.get('origin')!==process.env.BETTER_AUTH_URL)throw new CityAccessError(403,'Μη έγκυρη προέλευση.');
  if(req.headers.get('content-type')!=='application/json'||!/^\d{1,4}$/.test(req.headers.get('content-length')??''))return json({error:'Μη έγκυρο αίτημα.'},400);
  const actor=await getVerifiedCityUserId(req);
  if(!actor)throw new CityAccessError(401,'Απαιτείται σύνδεση.');
  const input=await req.json();
  const id=financialId(input?.id);
  await withCityTenant(actor,req.headers.get('x-city-organization-id'),'finance',async(db,org)=>{
   if(input.kind==='hold'||input.kind==='restore')return collectionHold(db,org,actor,input);
   if(input.kind==='void'){
    const result=await db.query('UPDATE city_crm.financial_costs SET voided_at=now(),voided_by=$3 WHERE organization_id=$1 AND id=$2 AND voided_at IS NULL',[org,id,actor]);
    if(!result.rowCount)throw new CityAccessError(409,'Η εγγραφή έχει αλλάξει.');
    return;
   }
   if(!['target','expense'].includes(input.kind))throw new CityAccessError(400,'Έλεγξε τον τύπο εγγραφής.');
   const date=financialDate(input.date,'Ημερομηνία',true)!;
   if(!/^(19|20)/.test(date)||date>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Athens'}).format(new Date()))throw new CityAccessError(400,'Έλεγξε την ημερομηνία.');
   const target=input.kind==='target';
   const result=await db.query(`INSERT INTO city_crm.financial_costs(organization_id,id,kind,title,booked_on,currency,amount_cents)
     VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`,[org,id,input.kind,target?'Στόχος εισπράξεων':financialText(input.title,160,'Περιγραφή',true),
     target?date.slice(0,4)+'-01-01':date,financialCurrency(input.currency),financialAmount(input.amount,'Ποσό').toString()]);
   if(!result.rowCount)throw new CityAccessError(409,'Η εγγραφή ή ο στόχος υπάρχει ήδη. Κάνε ανανέωση.');
  });
  return json({ok:true});
 }catch(e){
  if(e instanceof CityAccessError)return json({error:e.message},e.status);
  if(e instanceof FinancialInputError||e instanceof SyntaxError)return json({error:'Έλεγξε την ημερομηνία, το ποσό και την περιγραφή.'},400);
  return json({error:'Δεν επιβεβαιώθηκε η καταχώριση. Κάνε ανανέωση.'},503);
 }
}

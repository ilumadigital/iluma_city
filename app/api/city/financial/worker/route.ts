import {resumeMessages} from '@/lib/city-messages';
import {activateLeadContacts,syncLeadCalendar} from '@/lib/city-lead-calendar';
import {syncRenewalCalendar} from '@/lib/city-renewal-sync';
import {syncCalendarBookings} from '@/lib/city-calendar-sync';
import {dispatchPush} from '@/lib/city-push';
import {runSync} from '@/lib/city-mydata-sync';
import { controlState } from '@/lib/city-automation';
import { timingSafeEqual } from 'node:crypto';
import { after, NextResponse, type NextRequest } from 'next/server';
import {renderBrandedFinancialEmail} from '@/lib/city-financial-email-template';
import {readDocumentSettings,issuerContactEmail} from '@/lib/city-financial-documents';
import { claimFinancialEmail, financialDeliveryConfig, finishFinancialEmail, sendFinancialEmail, sendFinancialPreviewToMailpit } from '@/lib/city-financial-mail';
import { dueSubscriptions, generateBillingCycle } from '@/lib/city-recurring-billing';
import { nexiLiveConfig } from '@/lib/city-nexi-live';
import { dueNexiOrder, reconcileNexiPayment } from '@/lib/city-nexi-live-payments';
import { CityAccessError, withCityTenant } from '@/lib/city-tenant';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const json = (body:unknown,status=200)=>NextResponse.json(body,{status,headers:{'Cache-Control':'no-store'}});

function workerAuthorized(req:NextRequest) {
  const key = process.env.CITY_FINANCIAL_WORKER_TOKEN;
  const candidate = req.headers.get('authorization');
  if (!key || !/^[a-f0-9]{64}$/i.test(key) || !candidate || candidate.length!==71) return false;
  return timingSafeEqual(Buffer.from('Bearer '+key),Buffer.from(candidate,'utf8').subarray(0,71))
    && !req.headers.has('origin');
}

export async function POST(req:NextRequest) {
  const actor = process.env.CITY_FINANCIAL_AUTOMATION_ACTOR;
  const orgId = process.env.CITY_FINANCIAL_AUTOMATION_ORG;
  if (!workerAuthorized(req) || process.env.CITY_CRM_ENABLED!=='true' || !actor || !orgId)
    return json({error:'Not found'},404);
  const delivery = financialDeliveryConfig();
  const testJobId = req.nextUrl.searchParams.get('testJobId');
  if (testJobId !== null && (delivery?.mode !== 'test' ||
    !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(testJobId))) {
    return json({error:'Invalid test job'},400);
  }
  const paused = process.env.CITY_FINANCIAL_AUTOMATIONS_PAUSED==='true';
  try {
    if(testJobId===null){
      const state=await withCityTenant(actor,orgId,'finance',(db,org)=>controlState(db,org,true));
      try {
        const scheduler=await activateLeadContacts(actor,orgId,!state.paused&&!paused);
        // Return due leads before claiming push events. Keep external Calendar I/O off the billing path.
        if(scheduler)after(async()=>{
          try{await syncLeadCalendar(scheduler,orgId)}catch{console.warn('CITY_CONTACT_CALENDAR_RETRY')}
        });
      } catch {console.warn('CITY_CONTACT_WORKER_UNAVAILABLE')}
      if(!state.paused&&!paused){
        after(async()=>{
          try{await syncRenewalCalendar(actor,orgId)}catch{console.warn('CITY_RENEWAL_CALENDAR_RETRY')}
        });
        after(async()=>{try{await resumeMessages(actor,orgId)}catch{console.warn('CITY_MESSAGE_QUEUE_UNAVAILABLE')}});
        after(async()=>{
          try{await syncCalendarBookings(actor,orgId)}catch{console.warn('CITY_CALENDAR_CHECK_UNAVAILABLE')}
          try{await dispatchPush(actor,orgId,'calendar')}catch{console.warn('CITY_AGENDA_PUSH_UNAVAILABLE')}
        });
        try{await dispatchPush(actor,orgId)}catch{console.warn('CITY_PUSH_WORKER_UNAVAILABLE')}
      }
      if(state.paused||(paused&&delivery?.mode!=='mailpit'))return json({paused:true});
    }
    let cycles=0;
    let activated=0;
    if (!paused && testJobId===null) {
      const nexi=nexiLiveConfig();
      if (nexi) {
        try {
          const orderId=await dueNexiOrder(nexi);
          if (orderId) await reconcileNexiPayment(nexi,orderId);
        } catch {
          // Leave the reserved order for the next reconciliation without blocking email.
          console.warn('CITY_NEXI_RECONCILIATION_RETRY');
        }
      }
      const dueServices = await withCityTenant(actor,orgId,'finance',dueSubscriptions);
      for (const service of dueServices) {
        if (await withCityTenant(actor,orgId,'finance',(db,org)=>generateBillingCycle(db,org,actor,service.id))) cycles++;
      }
      // Installment dates are informational. Only an explicit operator action issues another request.
      const recipient=process.env.CITY_OFFER_NOTIFY_EMAIL?.trim();
      if(delivery?.mode==='live'&&recipient&&/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(recipient)){
        const event=await withCityTenant(actor,orgId,'finance',async(db,org)=>(await db.query(`
          WITH claimed AS (UPDATE city_crm.office_events SET state='review' WHERE organization_id=$1 AND kind='accepted'
          AND target=(SELECT target FROM city_crm.office_events WHERE organization_id=$1 AND kind='accepted' AND state='waiting'
          ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING target)
          SELECT p.id,p.title,c.name FROM claimed JOIN city_crm.proposals p ON p.organization_id=$1 AND p.id=target
          JOIN city_crm.clients c ON c.organization_id=$1 AND c.id=p.client_id`,[org])).rows[0]);
        if(event){
          const {configuration:cfg}=await withCityTenant(actor,orgId,'finance',readDocumentSettings);
          const fill=(s:string)=>s.replace(/\{(πελάτης|τίτλος)\}/g,(_,k)=>k==='πελάτης'?event.name:event.title);
          const text=fill(cfg.mailAccepted||'Αποδοχή προσφοράς · {πελάτης} · {τίτλος}');
          const subject=fill(cfg.mailAcceptedSubject||'ILUMA · Αποδοχή προσφοράς').replace(/[\r\n]/g,' ');
          const html=renderBrandedFinancialEmail({subject,preheader:subject,headline:'Αποδοχή προσφοράς',message:text,greeting:cfg.mailGreeting||'Καλησπέρα σας,',closing_note:cfg.mailClosing||'Η συμφωνία είναι διαθέσιμη στο City.',issuer_name:cfg.issuer,issuer_contact:issuerContactEmail(cfg)});
          const result=await sendFinancialEmail(orgId,{jobId:'accepted-'+event.id,kind:'proforma',pdf:Buffer.alloc(0),
            envelope:{to:[recipient],from:delivery.from,subject,text,html}},delivery.apiKey);
          if(result.ok)await withCityTenant(actor,orgId,'finance',(db,org)=>db.query("UPDATE city_crm.office_events SET state='submitted' WHERE organization_id=$1 AND kind='accepted' AND target=$2",[org,event.id]));
        }
      }
    }
    if(!paused&&testJobId===null){
      try{await runSync(actor,orgId)}catch{console.warn("CITY_MYDATA_REFRESH_UNAVAILABLE")}
    }
    if (!delivery) return json({activated,cycles,delivery:'disabled'});
    const job = await withCityTenant(actor,orgId,'finance',(db,org)=>
      claimFinancialEmail(db,org,delivery.from,delivery.testRecipient,testJobId??undefined));
    if (job.status!=='send') return json({activated,cycles,delivery:job.status});
    const result = delivery.mode==='mailpit'
      ? await sendFinancialPreviewToMailpit(job)
      : await sendFinancialEmail(orgId,job,delivery.apiKey);
    await withCityTenant(actor,orgId,'finance',(db,org)=>finishFinancialEmail(db,org,job,result));
    return json({activated,cycles,delivery:result.ok?'sent':result.retry?'retry':'failed'});
  } catch {
    return json({error:'Worker unavailable'},503);
  }
}

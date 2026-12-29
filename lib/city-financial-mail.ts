import { cityDate, cityDayAt } from './city-dates.ts';
import 'server-only';
import { randomUUID } from 'node:crypto';
import { createTransport } from 'nodemailer';
import { cityStagingMailpitEnabled, stagingOrigin } from './city-staging-preview';
import type { PoolClient } from 'pg';
import { getFinancialDocument, issuerContactEmail, persistDocumentPdf, type FinancialDocument } from './city-financial-documents';
import { linkUrl } from './city-payment-links';
import { renderBrandedFinancialEmail } from './city-financial-email-template';
import { statementMoney } from './city-client-statement';

type Envelope = { from: string; to: string[]; subject: string; html: string; text: string };
type Job = { service?:string; id: string; document_id: string; recipient: string; schedule_key:string; envelope: Envelope | null; attempts: number };
type Delivery = {
  status:'send'; jobId:string; lease:string; attempts:number; envelope:Envelope; kind:FinancialDocument['kind']; pdf:Buffer;
} | {status:'empty'|'skipped'};

type FinancialDeliveryConfig =
  | {mode:'mailpit';from:string;testRecipient:undefined}
  | {mode:'live'|'test';from:string;apiKey:string;testRecipient:string|undefined};

export function financialDeliveryConfig():FinancialDeliveryConfig|null {
  const mode = process.env.CITY_FINANCIAL_EMAIL_MODE;
  if (mode==='mailpit') {
    return cityStagingMailpitEnabled() ? {mode,from:'ILUMA City <city@iluma.test>',testRecipient:undefined} : null;
  }
  const from = process.env.CITY_FINANCIAL_EMAIL_FROM;
  const apiKey = process.env.CITY_RESEND_API_KEY;
  const testRecipient = mode==='test' ? process.env.CITY_FINANCIAL_EMAIL_TEST_RECIPIENT : undefined;
  if ((mode!=='live' && mode!=='test') || !from || !apiKey || (mode==='test' && !testRecipient)) return null;
  return { mode,from,apiKey,testRecipient };
}

function buildEnvelope(job:Job,document:FinancialDocument,from:string,paymentLink:string|null,remainingCents:string|null,testRecipient?:string):Envelope {
  const s = document.snapshot;
  const reminder=job.schedule_key!=='initial';
  const title = reminder ? 'Υπενθύμιση πληρωμής' : document.kind==='proforma' ? s.settings.proformaTitle : s.settings.receiptTitle;
  const money = statementMoney(BigInt(remainingCents??s.amountCents),s.currency);
  if (testRecipient) {
    // Test delivery can use a real test inbox. It never includes customer details, links or attachments.
    return {from,to:[testRecipient],subject:'[CITY TEST] Δοκιμή οικονομικού email',
      text:'Η δοκιμαστική αποστολή ολοκληρώθηκε.',html:renderBrandedFinancialEmail({
        subject:'[CITY TEST] Δοκιμή οικονομικού email',preheader:'Η δοκιμαστική αποστολή ολοκληρώθηκε.',
        headline:'Δοκιμή οικονομικού email',greeting:'Καλησπέρα σας,',
        message:'Η δοκιμαστική αποστολή ολοκληρώθηκε.',closing_note:'Ευχαριστούμε για τη συνεργασία.'
      })};
  }
  const cfg=s.settings;
  const agreement=job.service==='agreement'&&!reminder;
  const specific=agreement?(cfg.mailAgreement||'Η συμφωνία μας οριστικοποιήθηκε. Ακολουθεί η πρώτη απαίτηση πληρωμής.'):job.service==='domain'?cfg.mailDomain:job.service==='hosting'?cfg.mailHosting:job.service==='recurring'?cfg.mailMonthly:'';
  const intro=specific||(reminder?cfg.mailReminder:document.kind==='proforma'?cfg.mailRequest:cfg.mailReceipt)||'';
  const action=cfg.mailAction||'Προχωρήστε στην πληρωμή';
  const lines = [
    cfg.mailGreeting||'Καλησπέρα σας,',
    title+' '+document.number+(s.projectTitle?' για το έργο «'+s.projectTitle+'»':'')+'.',
    (document.kind==='proforma'?'Πληρωτέο υπόλοιπο ':'Εισπράχθηκε ')+money+'.',
    (intro?intro+' ':'')+'Το έγγραφο επισυνάπτεται σε PDF.'
  ];
  if (s.dueOn) lines.push('Ημερομηνία λήξης '+s.dueOn.split('-').reverse().join('/')+'.');
  const invoiceNotice = document.kind==='collection_receipt' && !reminder
    ? 'Το τιμολόγιό σας θα αποσταλεί με ξεχωριστό email εντός 48 ωρών.'
    : undefined;
  if (invoiceNotice) lines.push(invoiceNotice);
  const serviceSubject=agreement?(cfg.mailAgreementSubject||'Έναρξη συμφωνίας · Προτιμολόγιο'):job.service==='domain'?cfg.mailDomainSubject:job.service==='hosting'?cfg.mailHostingSubject:job.service==='recurring'?cfg.mailMonthlySubject:'';
  const prefix=reminder?cfg.mailReminderSubject:serviceSubject|| (document.kind==='proforma'?cfg.mailRequestSubject:cfg.mailReceiptSubject);
  const subject=(prefix||title).replace(/[\r\n]/g,' ')+' '+document.number;
  const actionUrl=paymentLink ? new URL(paymentLink) : null;
  const html=renderBrandedFinancialEmail({
    subject,preheader:lines[2],headline:agreement?'Έναρξη συμφωνίας':title,greeting:lines[0],message:lines[1]+' '+lines[3],
    amount_label:document.kind==='proforma'?'Πληρωτέο υπόλοιπο':'Ποσό που εισπράχθηκε',amount:money,
    project:s.projectTitle||s.itemLabel||'—',detail_label:'Αριθμός εγγράφου',detail_value:document.number,
    date_label:s.dueOn?'Προθεσμία πληρωμής':s.receivedOn?'Ημερομηνία είσπραξης':'Ημερομηνία έκδοσης',
    date_value:s.dueOn ? cityDate(s.dueOn) : s.receivedOn ? cityDate(s.receivedOn) : cityDayAt(s.issuedAt),
    action_url:actionUrl&&(actionUrl.protocol==='https:'||
      (actionUrl.origin===stagingOrigin&&cityStagingMailpitEnabled()))?actionUrl.href:undefined,
    action_label:action,invoice_notice:invoiceNotice,closing_note:cfg.mailClosing||'Ευχαριστούμε για τη συνεργασία.',
    issuer_name:s.settings.issuer,issuer_contact:issuerContactEmail(s.settings)
  });
  const text = [...lines,...(paymentLink?[action+' '+paymentLink]:[]),cfg.mailClosing||'Ευχαριστούμε για τη συνεργασία.',
    s.settings.issuer,'Για διευκρινίσεις: '+issuerContactEmail(s.settings)].join('\n\n');
  return {from,to:[job.recipient],subject,html,text};
}

export function previewFinancialEmail(document:FinancialDocument,recipient:string|null,reminder=false,service?:string) {
  const envelope=buildEnvelope({service,id:'',document_id:'',recipient:recipient??'',schedule_key:reminder?'reminder':'initial',envelope:null,attempts:0},
    document,'',null,null);
  return {recipient,subject:envelope.subject,text:envelope.text,html:envelope.html};
}

export async function claimFinancialEmail(db:PoolClient,org:string,from:string,testRecipient?:string,testJobId?:string):Promise<Delivery> {
  // After downtime keep only the latest scheduled notice that is due for each document.
  // An envelope already sent to a provider stays eligible for a same-key retry.
  if (!testRecipient) await db.query(`
    UPDATE city_crm.financial_email_queue old SET finished_as='suppressed',last_error='superseded'
    WHERE old.organization_id=$1 AND old.finished_as IS NULL AND old.scheduled_on IS NOT NULL AND old.attempts=0
      AND EXISTS (SELECT 1 FROM city_crm.financial_email_queue recent
        WHERE recent.organization_id=old.organization_id AND recent.document_id=old.document_id
          AND recent.scheduled_on>old.scheduled_on AND recent.next_attempt_at<=now())
  `,[org]);
  const {rows:[job]} = await db.query<Job>(`
    SELECT id,document_id,recipient,schedule_key,envelope,attempts FROM city_crm.financial_email_queue
    WHERE organization_id=$1 AND finished_as IS NULL AND next_attempt_at<=now()
      AND (lease_until IS NULL OR lease_until<now())
      AND ($2::text IS NULL OR recipient=$2)
      AND ($3::uuid IS NULL OR id=$3)
    ORDER BY next_attempt_at,id LIMIT 1 FOR UPDATE SKIP LOCKED
  `,[org,testRecipient??null,testJobId??null]);
  if (!job) return {status:'empty'};
  const doc = await getFinancialDocument(db,org,job.document_id);
  if (!doc) throw new Error('FINANCIAL_DOCUMENT_UNAVAILABLE');
  let link: string|null = null;
  let remainingCents: string|null = null;
  if (doc.kind==='proforma' && !testRecipient) {
    const {rows:[state]} = await db.query<{service:string;nonce:string;remaining:string;expired:boolean;paused:boolean;cancelled:boolean;late:boolean}>(`
      SELECT CASE WHEN y.agreement_id IS NULL AND r.ordinal=1 THEN 'agreement' ELSE s.kind END AS service,link.nonce, link.revoked_at IS NOT NULL OR link.expires_at<=now() AS expired,
        COALESCE(s.state='paused' OR s.pause_pending AND EXISTS (SELECT 1 FROM city_crm.financial_bank_submissions proof
          WHERE proof.organization_id=rq.organization_id AND proof.request_id=rq.id AND proof.state='pending'),false) AS paused,
        (y.agreement_id IS NOT NULL AND (s.id IS NULL OR s.state='cancelled')) AS cancelled,
        COALESCE(y.due_on+2<(now() AT TIME ZONE 'Europe/Athens')::date,false) AS late,
        (r.amount_cents-COALESCE((SELECT sum(a.amount_cents) FROM city_crm.financial_allocations a
          WHERE a.organization_id=r.organization_id AND a.receivable_id=r.id AND NOT EXISTS (
            SELECT 1 FROM city_crm.financial_payments x WHERE x.organization_id=a.organization_id AND x.reversed_payment_id=a.payment_id
          )),0))::text AS remaining
      FROM city_crm.financial_documents doc
      JOIN city_crm.financial_public_links link ON link.organization_id=doc.organization_id AND link.request_id=doc.request_id
      JOIN city_crm.financial_payment_requests rq ON rq.organization_id=link.organization_id AND rq.id=link.request_id
      JOIN city_crm.financial_receivables r ON r.organization_id=rq.organization_id AND r.id=rq.receivable_id
      LEFT JOIN city_crm.financial_billing_cycles y ON y.organization_id=r.organization_id AND y.agreement_id=r.agreement_id
      LEFT JOIN city_crm.financial_subscriptions s ON s.organization_id=y.organization_id AND s.id=y.subscription_id
      WHERE doc.organization_id=$1 AND doc.id=$2
        AND (NOT $3::boolean OR (
          EXISTS (SELECT 1 FROM city_crm.clients c WHERE c.organization_id=r.organization_id AND c.id=r.client_id AND c.deleted_at IS NULL)
          AND NOT EXISTS (SELECT 1 FROM city_crm.office_events e WHERE e.organization_id=r.organization_id AND e.kind='archive' AND e.target=r.agreement_id AND e.state='hidden')
          AND NOT EXISTS (SELECT 1 FROM city_crm.collection_holds h WHERE h.organization_id=r.organization_id AND h.request_id=rq.id AND h.restored_at IS NULL)))
    `,[org,doc.id,job.schedule_key.startsWith('manual:')]);
    if (!state||BigInt(state.remaining)<=BigInt(0)||state.expired||state.cancelled||state.late) {
      const reason=state?.expired?'link_inactive':state?.cancelled?'service_cancelled':state?.late?'old_cycle':'request_closed';
      await db.query("UPDATE city_crm.financial_email_queue SET finished_as='suppressed',last_error=$3 WHERE organization_id=$1 AND id=$2",
        [org,job.id,reason]);
      return {status:'skipped'};
    }
    job.service=state.service;
    if (state.paused) {
      await db.query("UPDATE city_crm.financial_email_queue SET next_attempt_at=now()+interval '1 hour',last_error='delivery_paused' WHERE organization_id=$1 AND id=$2",
        [org,job.id]);
      return {status:'skipped'};
    }
    remainingCents=state.remaining;
    link = linkUrl(state.nonce,org);
    if (!link) {
      await db.query("UPDATE city_crm.financial_email_queue SET next_attempt_at=now()+interval '10 minutes',last_error='portal_unconfigured' WHERE organization_id=$1 AND id=$2",
        [org,job.id]);
      return {status:'skipped'};
    }
  }

  if (doc.kind==='collection_receipt' && !testRecipient) {
    const {rowCount} = await db.query(`
      SELECT 1 FROM city_crm.financial_documents doc
      JOIN city_crm.financial_payments reversal ON reversal.organization_id=doc.organization_id AND reversal.reversed_payment_id=doc.payment_id
      WHERE doc.organization_id=$1 AND doc.id=$2
    `,[org,doc.id]);
    if (rowCount) {
      await db.query("UPDATE city_crm.financial_email_queue SET finished_as='suppressed',last_error='payment_reversed' WHERE organization_id=$1 AND id=$2",
        [org,job.id]);
      return {status:'skipped'};
    }
  }

  // Keep the entire first envelope, so retries use the same provider idempotency key and payload.
  const envelope = job.envelope??buildEnvelope(job,doc,from,link,remainingCents,testRecipient);
  if (job.envelope && (testRecipient ? job.envelope.to[0]!==testRecipient||!job.envelope.subject.startsWith('[CITY TEST]')
    : job.envelope.subject.startsWith('[CITY TEST]') || (link!==null && !job.envelope.text.includes(link)))) {
    await db.query("UPDATE city_crm.financial_email_queue SET finished_as='failed',last_error='delivery_context_changed' WHERE organization_id=$1 AND id=$2",
      [org,job.id]);
    return { status:'skipped' };
  }

  const lease = randomUUID();
  const {rowCount} = await db.query(`
    UPDATE city_crm.financial_email_queue
    SET envelope=$3,claim_id=$4,attempts=attempts+1,first_attempt_at=COALESCE(first_attempt_at,now()),
      lease_until=now()+interval '2 minutes'
    WHERE organization_id=$1 AND id=$2 AND attempts<7
      AND (first_attempt_at IS NULL OR first_attempt_at>now()-interval '20 hours')
  `,[org,job.id,JSON.stringify(envelope),lease]);
  if (!rowCount) {
    await db.query("UPDATE city_crm.financial_email_queue SET finished_as='failed',last_error='retry_window_closed' WHERE organization_id=$1 AND id=$2",
      [org,job.id]);
    return {status:'skipped'};
  }

  await db.query("INSERT INTO city_crm.automation_events(organization_id,job_id,event,attempt) VALUES($1,$2,'start',$3)",[org,job.id,job.attempts+1]);
  try {
    const pdf = testRecipient ? Buffer.alloc(0) : await persistDocumentPdf(db,org,doc);
    return {status:'send',jobId:job.id,lease,attempts:job.attempts+1,envelope,kind:doc.kind,pdf};
  } catch {
    // PDF errors occur before dispatch. Release this claim and retry without reissuing the document.
    await finishFinancialEmail(db,org,{jobId:job.id,lease,attempts:job.attempts+1},
      {ok:false,retry:true,error:'pdf_generation_failed'});
    return {status:'skipped'};
  }
}

type SendResult = {ok:true;providerId:string} | {ok:false;retry:boolean;error:string};
type Claim = Extract<Delivery,{status:'send'}>;

export async function sendFinancialEmail(org:string,claim:Pick<Claim,'jobId'|'envelope'|'kind'|'pdf'>,key:string,send=fetch):Promise<SendResult> {
  return deliverFiles(org,claim.jobId,claim.envelope,claim.pdf.length ? [{
        filename:claim.kind==='proforma'?'proforma.pdf':'collection-receipt.pdf',
        content:claim.pdf
      }] : [],key,send);
}

export async function deliverFiles(org:string,jobId:string,envelope:Envelope,
  files:{filename:string;content:Buffer}[],key:string,send=fetch):Promise<SendResult> {
  try {
    const response = await send('https://api.resend.com/emails',{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(12000),
      headers:{'Authorization':'Bearer '+key,'Content-Type':'application/json','Idempotency-Key':'city/'+org+'/'+jobId},
      body:JSON.stringify({...envelope,attachments:files.map(f=>({filename:f.filename,content:f.content.toString('base64')}))})
    });
    if (!response.ok) return {ok:false,retry:response.status===429||response.status===409||response.status>=500,
      error:'provider_http_'+response.status};
    const result = await response.json() as {id?:unknown};
    if (typeof result.id!=='string' || result.id.length>200 || !result.id) return {ok:false,retry:true,error:'provider_response'};
    return {ok:true,providerId:result.id};
  } catch {
    return {ok:false,retry:true,error:'provider_unavailable'};
  }
}

export function testPaymentLinkConfig() {
  const delivery = financialDeliveryConfig();
  const origin = process.env.BETTER_AUTH_URL;
  if (delivery?.mode !== 'test' || !delivery.testRecipient || !origin ||
      !/^[^\s,;<>@]+@[^\s,;<>@]+\.[^\s,;<>@]+$/.test(delivery.testRecipient)) return null;
  try {
    const url = new URL(origin);
    if (url.protocol !== 'https:' || url.origin !== origin) return null;
    return {from:delivery.from,apiKey:delivery.apiKey,recipient:delivery.testRecipient,origin};
  } catch {
    return null;
  }
}

export function sendTestPaymentLink(org:string,documentId:string,requestKey:string,
  config:NonNullable<ReturnType<typeof testPaymentLinkConfig>>,send=fetch) {
  const url = config.origin+'/api/city/financial/documents/'+encodeURIComponent(documentId)+'?preview=card&testAttempt='+encodeURIComponent(requestKey);
  const notice = 'Δοκιμή ροής πληρωμής στο ILUMA City. Ο σύνδεσμος απαιτεί σύνδεση στο City.';
  return sendFinancialEmail(org,{
    jobId:'test-payment-link-'+documentId+'-'+requestKey,
    kind:'proforma',
    pdf:Buffer.alloc(0),
    envelope:{
      from:config.from,to:[config.recipient],
      subject:'[CITY TEST] Δοκιμαστικός σύνδεσμος πληρωμής',
      text:notice+'\n\nΆνοιγμα δοκιμής: '+url,
      html:renderBrandedFinancialEmail({
        subject:'[CITY TEST] Δοκιμαστικός σύνδεσμος πληρωμής',preheader:notice,
        headline:'Δοκιμαστικός σύνδεσμος πληρωμής',greeting:'Καλησπέρα σας,',message:notice,
        action_url:url,action_label:'Άνοιγμα δοκιμής πληρωμής',closing_note:'Ευχαριστούμε για τη συνεργασία.'
      })
    }
  },config.apiKey,send);
}

export async function sendFinancialPreviewToMailpit(claim:Claim):Promise<SendResult> {
  if (!cityStagingMailpitEnabled()) return {ok:false,retry:false,error:'mailpit_disabled'};
  const transport = createTransport({
    host:'mailpit',port:1025,ignoreTLS:true,connectionTimeout:5000,greetingTimeout:5000,socketTimeout:10000,
    disableFileAccess:true,disableUrlAccess:true
  });
  const messageId = '<city.'+claim.jobId+'@iluma.test>';
  try {
    await transport.sendMail({
      ...claim.envelope,messageId,
      attachments:claim.pdf.length ? [{
        filename:claim.kind==='proforma'?'proforma.pdf':'collection-receipt.pdf',
        content:claim.pdf,contentType:'application/pdf'
      }] : []
    });
    return {ok:true,providerId:messageId};
  } catch (issue) {
    const response = (issue as {responseCode?:number}).responseCode;
    return {ok:false,retry:typeof response!=='number'||response<500,error:'mailpit_delivery_failed'};
  } finally {
    transport.close();
  }
}

export async function finishFinancialEmail(db:PoolClient,org:string,claim:Pick<Claim,'jobId'|'lease'|'attempts'>,result:SendResult) {
  const disposition = result.ok?'sent':result.retry&&claim.attempts<7?null:'failed';
  const delaySeconds = Math.min(900,30 * 2**(claim.attempts-1));
  const finished=await db.query(`
    UPDATE city_crm.financial_email_queue SET finished_as=$4::text,
      sent_at=CASE WHEN $4='sent' THEN now() END,provider_id=$5,last_error=$6,
      next_attempt_at=now()+make_interval(secs=>$7),lease_until=NULL,claim_id=NULL
    WHERE organization_id=$1 AND id=$2 AND claim_id=$3 AND finished_as IS NULL
  `, [org,claim.jobId,claim.lease,disposition,result.ok?result.providerId:null,result.ok?null:result.error,delaySeconds]);
  if(finished.rowCount)await db.query('INSERT INTO city_crm.automation_events(organization_id,job_id,event,attempt) VALUES($1,$2,$3,$4)',
    [org,claim.jobId,disposition??'waiting',claim.attempts]);
}

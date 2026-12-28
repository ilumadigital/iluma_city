import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';

const origin = 'http://127.0.0.1:3316';
const password = process.env.CITY_STAGE_CI_PASSWORD;
const clientId = '54bab127-3b9b-4bbe-a37a-7aa076ae253a';
const email = 'tester@iluma.test';
assert.match(password ?? '', /^[a-f0-9]{36}$/, 'A disposable staging password is required');
const cookies = new Map();

async function call(path, { body, key, status = 200 } = {}) {
  const headers = { origin: origin, cookie: [...cookies].map(([name,value])=>name+'='+value).join('; ') };
  if (body) headers['content-type'] = 'application/json';
  if (key) headers['idempotency-key'] = key;
  const response = await fetch(origin+path,{
    method:body?'POST':'GET',headers,body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(10000)
  });
  assert.equal(response.status,status,path);
  for (const header of response.headers.getSetCookie()) {
    const pair = header.split(';',1)[0];
    const end = pair.indexOf('=');
    cookies.set(pair.slice(0,end),pair.slice(end+1));
  }
  return response;
}

async function readMail(path) {
  const response = await fetch('http://127.0.0.1:8025'+path,{signal:AbortSignal.timeout(3000)});
  assert.equal(response.status,200,path);
  return response;
}

async function expectMail(subjectPrefix,filename,documentPath,excludeSubject=null) {
  for (let attempt=0;attempt<30;attempt++) {
    const {messages} = await (await readMail('/api/v1/messages')).json();
    const matches = messages.filter(message=>message.Subject!==excludeSubject&&message.Subject.startsWith(subjectPrefix));
    assert.ok(matches.length<=1,'Mailpit received duplicate emails for '+subjectPrefix);
    if (matches.length===1) {
      const message = await (await readMail('/api/v1/message/'+matches[0].ID)).json();
      assert.equal(message.To[0].Address,'client@example.test');
      assert.ok(message.HTML);
      assert.ok(message.Text);
      assert.equal(message.Attachments.length,1);
      const attachment = message.Attachments[0];
      assert.equal(attachment.FileName,filename);
      const part = '/api/v1/message/'+message.ID+'/part/'+attachment.PartID;
      const mailPdf = Buffer.from(await (await readMail(part)).arrayBuffer());
      const originalPdf = Buffer.from(await (await call(documentPath)).arrayBuffer());
      assert.equal(mailPdf.subarray(0,5).toString(),'%PDF-');
      assert.deepEqual(mailPdf,originalPdf,'Mailpit attachment matches the issued PDF');
      return message;
    }
    await setTimeout(1000);
  }
  assert.fail('Message did not appear in Mailpit: '+subjectPrefix);
}

function authenticatorCode(uri) {
  const params = new URL(uri).searchParams;
  const characters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const base32 = params.get('secret').toUpperCase().replace(/=+$/,'');
  const bytes = [];
  let value = 0;
  let bits = 0;
  for (const char of base32) {
    const index = characters.indexOf(char);
    assert.ok(index>=0,'Unexpected TOTP secret encoding');
    value = (value<<5)|index;
    bits += 5;
    if (bits>=8) {
      bits -= 8;
      bytes.push((value>>bits)&255);
    }
  }
  const time = Buffer.alloc(8);
  time.writeBigUInt64BE(BigInt(Math.floor(Date.now()/1000/Number(params.get('period')??'30'))));
  const result = createHmac((params.get('algorithm')??'SHA1').toLowerCase(),Buffer.from(bytes)).update(time).digest();
  const offset = result[result.length-1]&15;
  return String((result.readUInt32BE(offset)&0x7fffffff)%1000000).padStart(6,'0');
}

await call('/api/city/financial',{status:401});
await call('/api/city/settings/financial-health',{status:401});
const entryPath = '/api/city/login-check';
const gated = await (await call('/login')).text();
assert.match(gated,/data-city-entry/);
assert.doesNotMatch(gated,/type="password"|Απαιτείται σύνδεση/);
const refused = await call('/api/auth/sign-in/email',{body:{email,password},status:403});
assert.equal((await refused.json()).code,'CITY_ENTRY_REQUIRED');
const wrongOrigin = await fetch(origin+entryPath,{method:'POST',headers:{origin:'https://example.test'}});
assert.equal(wrongOrigin.status,403);
assert.equal(wrongOrigin.headers.has('set-cookie'),false);
// The isolated loopback environment has no Cloudflare credentials or external network access.
const entry = await call(entryPath,{body:{}});
assert.equal((await entry.json()).allowed,true);
assert.match(entry.headers.get('set-cookie'),/HttpOnly/i);
assert.ok(cookies.get('city-entry'));
assert.match(await (await call('/login')).text(),/type="password"/);
await call('/api/auth/sign-in/email',{body:{email,password}});
assert.equal(cookies.get('city-entry'),'');
console.log('PASS entry gate, origin check, password form and approval removal');
await call('/api/city/financial',{status:403});
const enrollment = await (await call('/api/auth/two-factor/enable',{body:{password,method:'totp',issuer:'ILUMA CITY'}})).json();
assert.equal(enrollment.method,'totp');
await call('/api/auth/two-factor/verify-totp',{body:{code:authenticatorCode(enrollment.totpURI),trustDevice:false}});

const today = new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Athens'}).format(new Date());
const identityKey=randomUUID();
const identity={name:'Example O.E. || Example Agency'};
const savedIdentity=await (await call('/api/city/clients',{body:identity,key:identityKey,status:201})).json();
assert.equal(savedIdentity.name,'Example O.E.');
assert.equal(savedIdentity.trade_name,'Example Agency');
assert.equal((await (await call('/api/city/clients',{body:identity,key:identityKey})).json()).id,savedIdentity.id);
const searchReply=await (await call('/api/city/clients?q=Example%20Agency')).json();
assert.ok(searchReply.clients.some(c=>c.id===savedIdentity.id));
const agreement = {
  action:'save',intent:'finalize',clientId,title:'Staging agreement',agreedOn:today,
  currency:'EUR',amount:'1000',vat:'0',vatIncluded:true,
  installments:[{label:'Προκαταβολή',basis:'percent',value:'40'},{label:'Παράδοση',basis:'percent',value:'60'}]
};

const preview = await call('/api/city/financial?preview=pdf',{body:agreement});
assert.match(preview.headers.get('content-type'),/^application\/pdf$/);
assert.equal(Buffer.from(await preview.arrayBuffer()).subarray(0,5).toString(),'%PDF-');

const finalized = await (await call('/api/city/financial',{body:agreement,key:randomUUID()})).json();
const workspacePath = '/api/city/financial?client='+clientId;
const getWorkspace = async () => (await call(workspacePath)).json();
let view = await getWorkspace();
const first = view.receivables.find(row=>row.agreement_id===finalized.result.id&&row.ordinal===1);
const second = view.receivables.find(row=>row.agreement_id===finalized.result.id&&row.ordinal===2);
assert.equal(first.amount_cents,'40000');
assert.equal(second.amount_cents,'60000');
assert.ok(first.request_id);
assert.ok(['queued','sent'].includes(first.email_status));
assert.equal(second.request_id,null);
const proformaPath = '/api/city/financial/documents/'+first.document_id;
const proformaPdf = await call(proformaPath);
assert.equal(Buffer.from(await proformaPdf.arrayBuffer()).subarray(0,5).toString(),'%PDF-');
const cardPath = proformaPath+'?preview=card';
const anonymousPreview = await fetch(origin+cardPath,{signal:AbortSignal.timeout(10000)});
assert.equal(anonymousPreview.status,401);
const sessionCookie = [...cookies].map(([name,value])=>name+'='+value).join('; ');
const foreignPreview = await fetch(origin+cardPath,{
  method:'POST',headers:{origin:'https://example.test',cookie:sessionCookie},
  body:new URLSearchParams({amount:'1'}),signal:AbortSignal.timeout(10000)
});
assert.equal(foreignPreview.status,403);
const cardPreview = await call(cardPath);
assert.equal(cardPreview.headers.get('referrer-policy'),'same-origin');
const cardForm = await cardPreview.text();
assert.ok(cardForm.includes('<meta name="referrer" content="same-origin">'));
assert.match(cardForm, /type="hidden" name="amount"[^>]+value="400\.00"/);
for (const [amount, expected, status] of [
  ['100,00', /role="alert"/, 422],
  ['400', /καλύπτει ολόκληρο το υπόλοιπο/, 200],
  ['450.00', /role="alert"/, 422],
  ['0', /role="alert"/, 422],
  ['1.001', /role="alert"/, 422],
]) {
  const preview = await fetch(origin+cardPath,{
    method:'POST',
    headers:{origin,cookie:sessionCookie},
    body:new URLSearchParams({amount}),signal:AbortSignal.timeout(10000)
  });
  assert.equal(preview.status,status);
  assert.match(await preview.text(),expected);
}
assert.equal((await getWorkspace()).receivables.find(row=>row.id===first.id).paid_cents,'0');
assert.ok(first.payment_url,'Staging payment link was issued');

// Preview must work without provider credentials and must never publish an unsent link.
async function smsPreview(kind,id,link){
  const result=await (await call('/api/city/office',{body:{action:'status',kind,id,link}})).json();
  assert.equal(result.enabled,false);
  assert.equal(new URL(result.short).origin,origin);
  assert.match(new URL(result.short).pathname,kind==='offer'?/^\/offer\/[\w-]{22}$/:/^\/p\/[\w-]{22}$/);
  assert.ok(result.short.length<link.length);
  assert.equal((await fetch(result.short,{redirect:'manual'})).status,404);
}
await smsPreview('payment',first.request_id,first.payment_url);


const agreementSubject = 'Έναρξη συμφωνίας · Προτιμολόγιο ';
const proformaMail = await expectMail(agreementSubject,'proforma.pdf',proformaPath);
assert.ok(proformaMail.HTML.includes(first.payment_url));
const publicPage = await fetch(first.payment_url,{signal:AbortSignal.timeout(5000)});
assert.equal(publicPage.status,200);
assert.equal(publicPage.headers.get('referrer-policy'),'no-referrer');
assert.match(publicPage.headers.get('cache-control')||'',/no-store/);
assert.match(publicPage.headers.get('x-robots-tag')||'',/noindex/);
const tamper = url => url.slice(0,-1)+(url.endsWith('A')?'B':'A');
assert.equal((await fetch(tamper(first.payment_url))).status,404);
assert.equal((await fetch(tamper(first.payment_url)+'/pdf')).status,404);
assert.equal((await fetch(first.payment_url+'/card',{method:'POST',headers:{origin:'https://example.test'}})).status,404);
const paymentPage = await publicPage.text();
assert.ok(paymentPage.includes('Staging agreement'));
assert.ok(paymentPage.includes('Τραπεζική μεταφορά'));
assert.ok(paymentPage.includes('Πληρωμή με κάρτα'));
assert.ok(!paymentPage.includes('name="pdf"'), 'Overview must not expose the upload form');
assert.ok(!paymentPage.includes('IBAN'), 'Bank details belong to the selected account');

const bankId='124ecdf1-baac-426c-8a3c-e783a26f0107';
const bankListPage=await fetch(first.payment_url+'?step=banks',{signal:AbortSignal.timeout(5000)});
assert.equal(bankListPage.status,200);
assert.match(await bankListPage.text(),/Δοκιμαστική τράπεζα/);
const bankDetails=await fetch(first.payment_url+'?step=bank&bank='+bankId,{signal:AbortSignal.timeout(5000)});
assert.equal(bankDetails.status,200);
const bankDetailsBody=await bankDetails.text();
assert.ok(bankDetailsBody.includes('IBAN'));
assert.ok(bankDetailsBody.includes('Ολοκλήρωσα την κατάθεση'));
assert.ok(bankDetailsBody.includes('data-copy="iban"'));
const nonce=bankDetails.headers.get('content-security-policy')?.match(/script-src 'nonce-([^']+)'/)?.[1];
assert.ok(nonce && bankDetailsBody.includes('nonce="'+nonce+'"'),'Copy script needs a matching CSP nonce');
assert.equal(bankDetails.headers.get('referrer-policy'),'no-referrer');
const invalidBank=await fetch(first.payment_url+'?step=bank&bank=00000000-0000-4000-8000-000000000000');
assert.equal(invalidBank.status,404);
const uploadPage=await fetch(first.payment_url+'?step=upload&bank='+bankId,{signal:AbortSignal.timeout(5000)});
assert.equal(uploadPage.status,200);
assert.equal(uploadPage.headers.get('referrer-policy'),'same-origin');
assert.ok((await uploadPage.text()).includes('name="pdf"'));

const proof = await fetch(first.payment_url+'/pdf',{signal:AbortSignal.timeout(5000)});
assert.equal(proof.status,200);
const proofBytes = await proof.arrayBuffer();
const deposit = new FormData();
deposit.set('bank',bankId);
deposit.set('amount','100');
deposit.set('date',today);
deposit.set('pdf',new Blob([proofBytes],{type:'application/pdf'}),'staging-proof.pdf');
const upload = await fetch(first.payment_url+'/deposit',{
  method:'POST',headers:{origin},body:deposit,signal:AbortSignal.timeout(12000)
});
if (upload.status!==201) throw new Error('Deposit HTTP '+upload.status+' '+(await upload.text()).match(/<h1>.*?<\/h1>/)?.[0]);
const confirmationPage=await upload.text();
assert.match(confirmationPage,/Αναμονή επιβεβαίωσης/);
assert.match(confirmationPage,/Ευχαριστούμε/);
assert.doesNotMatch(confirmationPage,/Επιστροφή στο αίτημα/);
const pendingPage=await fetch(first.payment_url,{signal:AbortSignal.timeout(5000)});
assert.equal(pendingPage.status,200);
const pendingBody=await pendingPage.text();
assert.match(pendingBody,/Καταθετήριο σε αναμονή επιβεβαίωσης/);
assert.ok(!pendingBody.includes('?step=banks'),'Do not encourage duplicate submissions');
const pendingUpload=await fetch(first.payment_url+'?step=upload&bank='+bankId);
assert.equal(pendingUpload.status,409);
assert.equal((await fetch(first.payment_url+'?step=card')).status,409);
assert.ok(!pendingBody.includes('?step=card'));
const bankPath = '/api/city/financial/bank';
const {submissions} = await (await call(bankPath)).json();
assert.equal(submissions.length,1);
assert.equal(submissions[0].state,'pending');
const getTasks=async()=>await (await call('/api/city/office?view=tasks')).json();
assert.equal((await getTasks()).length,0);
assert.deepEqual(await (await call(bankPath+'/'+submissions[0].id)).arrayBuffer(),proofBytes);
assert.equal((await getWorkspace()).receivables.find(row=>row.id===first.id).paid_cents,'0');

const {paymentId} = await (await call(bankPath,{body:{
  action:'confirm',id:submissions[0].id,receivedOn:today,amount:'100',sendReceipt:true
}})).json();
view = await getWorkspace();
const invoiceJobs=await getTasks();
assert.equal(invoiceJobs.length,1);
assert.equal(invoiceJobs[0].target,paymentId);
assert.equal(invoiceJobs[0].state,'open');
assert.equal(invoiceJobs[0].amount_cents,'10000');
assert.equal(invoiceJobs[0].vat,'0');
for (const state of ['progress','done','open']) {
  await call('/api/city/office',{body:{action:'task',id:paymentId,state}});
  assert.equal((await getTasks())[0].state,state);
}
const balance = view.receivables.find(row=>row.id===first.id);
assert.equal(BigInt(balance.amount_cents)-BigInt(balance.paid_cents),30000n);
const partialPage=await fetch(first.payment_url,{signal:AbortSignal.timeout(5000)});
assert.equal(partialPage.status,200);
const partialBody=await partialPage.text();
assert.ok(!partialBody.includes('Καταθετήριο σε αναμονή επιβεβαίωσης'));
assert.ok(partialBody.includes('?step=banks'),'A confirmed partial payment allows another deposit');
const receiptPath = '/api/city/financial/documents/'+view.payments.find(row=>row.id===paymentId).document_id;
const receiptPdf = await call(receiptPath);
assert.equal(Buffer.from(await receiptPdf.arrayBuffer()).subarray(0,5).toString(),'%PDF-');
await expectMail('Απόδειξη είσπραξης ','collection-receipt.pdf',receiptPath);
const healthPath='/api/city/settings/financial-health';
await call(healthPath+'?offset=-1',{status:400});
const latencies=[];
for(let i=0;i<10;i++){
  const start=performance.now();
  const status=await (await call(healthPath)).json();
  latencies.push(performance.now()-start);
  assert.ok(status.activity.items.length>0&&status.activity.items.length<=20);
  assert.ok(status.activity.items.every(row=>!('recipient' in row||'envelope' in row)));
  assert.ok(Number.isInteger(status.cycles)&&Number.isInteger(status.installments));
}
latencies.sort((a,b)=>a-b);
console.log('PASS private automation status, local sample n=10 median ms',Math.round((latencies[4]+latencies[5])/2),'max ms',Math.round(latencies[9]));
console.log('PASS staging 2FA, Mailpit, scanned proof, pending balance, confirmation and receipt');

if(process.env.GITHUB_ACTIONS==='true'){
 // Exercise the HTTP handlers, including the shared identity and transaction boundaries.
 const company_name='Staging Quick Log',source='stage-'+randomUUID();
 const lead=await (await call('/api/city/leads',{body:{company_name,source},key:randomUUID(),status:201})).json();
 const log={lead_id:lead.id,outcome:'Booked',due_at:'2032-05-04T14:30',sync:true,previous:'to_call'};
 const key=randomUUID();
 const entry=await (await call('/api/city/activities',{body:log,key,status:201})).json();
 const retry=await (await call('/api/city/activities',{body:log,key})).json();
 assert.equal(retry.id,entry.id);
 await call('/api/city/activities',{body:{...log,due_at:'2032-05-05T14:30'},key,status:409});
 const history=async()=> (await call('/api/city/activities?mine=1&source='+source+'&lead='+lead.id)).json();
 const beforeUndo=await history();
 assert.deepEqual([beforeUndo.calls,beforeUndo.booked,beforeUndo.leads[0].status],[1,1,'booked']);
 const getMeetings=async()=> (await (await call('/api/city/work?mode=calendar')).json()).items.filter(item=>item.id===entry.id);
 assert.equal((await getMeetings()).length,1);
 await call('/api/city/activities',{body:{action:'undo',id:entry.id},key:randomUUID()});
 assert.equal((await history()).calls,0);
 assert.equal((await getMeetings()).length,0);
 const updated=await (await call('/api/city/leads?q='+source)).json();
 assert.equal(updated.total,1);
 assert.equal(updated.leads[0].status,'to_call');
 const card={kind:'board',id:randomUUID(),version:0,title:'Staging project',priority:2,client_id:clientId,stage:'Κλεισμένο'};
 await call('/api/city/work',{body:card});
 const work=await (await call('/api/city/work?mode=board')).json();
 assert.ok(work.items.some(item=>item.id===card.id));
 console.log('PASS authenticated Quick Log, idempotency, history, undo, lead status, calendar and Board');
 const teamPath='/api/city/team';
 const invitedEmail='teammate@example.test';
 const invite=await (await call(teamPath,{body:{action:'invite',email:invitedEmail,role:'viewer'}})).json();
 const originalCookies=new Map(cookies);
 cookies.clear();
 await call(teamPath,{body:{action:'register',token:invite.token,email:invitedEmail,name:'Staging teammate',password}});
 await call(entryPath,{body:{}});
 await call('/api/auth/sign-in/email',{body:{email:invitedEmail,password}});
 await call(teamPath,{body:{action:'accept',token:invite.token},status:403});
 const setup=await (await call('/api/auth/two-factor/enable',{body:{password,method:'totp',issuer:'ILUMA CITY'}})).json();
 await call('/api/auth/two-factor/verify-totp',{body:{code:authenticatorCode(setup.totpURI),trustDevice:false}});
 await call(teamPath,{body:{action:'accept',token:invite.token}});
 await call(teamPath,{body:{action:'accept',token:invite.token},status:409});
 await call(teamPath,{status:403});
 await call('/api/city/financial',{status:403});
 await call('/api/city/mydata/sync',{status:403});
 const viewerCookies=new Map(cookies);
 function restoreCookies(values){cookies.clear();for(const [k,v] of values)cookies.set(k,v)}
 restoreCookies(originalCookies);
 const teammate=(await (await call(teamPath)).json()).members.find(row=>row.email===invitedEmail);
 assert.equal(teammate.role,'viewer');
 await call(teamPath,{body:{action:'notice',target:teammate.user,body:'Welcome'}});
 restoreCookies(viewerCookies);
 const inbox=await (await call(teamPath+'?inbox=unread')).json();
 assert.ok(inbox.items.some(i=>i.title==='Welcome'));
 await call(teamPath,{body:{action:'seen',ids:inbox.items.map(i=>i.id)}});
 assert.equal((await (await call(teamPath+'?inbox=unread')).json()).unread,0);
 restoreCookies(originalCookies);
 await call(teamPath,{body:{action:'remove',target:teammate.user,previous:'viewer'}});
 restoreCookies(viewerCookies);
 await call(teamPath+'?inbox=all',{status:403});
 restoreCookies(originalCookies);
 console.log('PASS invitation, 2FA enrollment, scoped inbox and immediate revocation');
 const signedPost=(path,key,payload,age=0)=>{
   const stamp=String(Math.floor(Date.now()/1000)-age),body=JSON.stringify(payload);
   const mac=createHmac('sha256',Buffer.from(key,'hex')).update(['POST',path,stamp,body].join('\n')).digest('hex');
   return fetch(origin+path,{method:'POST',redirect:'error',signal:AbortSignal.timeout(6000),
     headers:{'content-type':'application/json','x-city-timestamp':stamp,'x-city-signature':'v1='+mac},body});
 };
 const website='/api/v1/integrations/website/leads',summary='/api/v1/backstage/summary';
 const webKey=process.env.CITY_CI_LEAD_KEY,bsKey=process.env.CITY_CI_SUMMARY_KEY;
 assert.notEqual(webKey,bsKey);
 const submission={submissionId:randomUUID(),fullName:'Δοκιμή CITY',companyName:'Example Studio',projectDescription:'Ραδιοφωνική διαφήμιση',
   source:'iluma.gr',email:'lead@example.test',phone:'6900000000',city:'Αθήνα',submittedAt:new Date().toISOString()};
 assert.equal((await signedPost(website,bsKey,submission)).status,401);
 const leadResult=await signedPost(website,webKey,submission);
 assert.equal(leadResult.status,201);
 const saved=await leadResult.json();
 assert.equal(saved.created,true);
 const contactPath='/api/city/leads/'+saved.id+'/contact.vcf';
 assert.equal((await fetch(origin+contactPath)).status,401);
 await call('/api/city/leads/'+randomUUID()+'/contact.vcf',{status:404});
 const contact=await call(contactPath);
 assert.match(contact.headers.get('content-type'),/^text\/vcard/i);
 assert.match(contact.headers.get('content-disposition'),/^inline; filename="ILUMA-CRM-LEAD\.vcf"$/);
 assert.match(contact.headers.get('cache-control'),/no-store/);
 const vcard=await contact.text();
 assert.ok(vcard.includes('FN:Δοκιμή CITY\r\nORG:ILUMA CRM LEAD\r\nTEL;TYPE=CELL:+306900000000\r\nEMAIL;TYPE=INTERNET:lead@example.test\r\n'));
 assert.doesNotMatch(vcard,/Example Studio|Ραδιοφωνική|Αθήνα/);
 console.log('PASS private lead vCard with Greek name, organization, phone and email');
 const replay=await signedPost(website,webKey,submission);
 assert.equal(replay.status,200);
 assert.deepEqual(await replay.json(),{id:saved.id,created:false});
 assert.equal((await signedPost(website,webKey,{...submission,phone:'200'})).status,409);
 const account={reference:'bs:'+'a'.repeat(24)+':'+clientId};
 assert.equal((await signedPost(summary,webKey,account)).status,404);
 assert.equal((await signedPost(summary,bsKey,account,120)).status,404);
 assert.equal((await signedPost(summary,bsKey,{reference:'unknown'})).status,404);
 const customerSummary=await signedPost(summary,bsKey,account);
 assert.equal(customerSummary.status,200);
 assert.match(customerSummary.headers.get('cache-control')||'',/no-store/);
 assert.deepEqual(await customerSummary.json(),{totals:[{currency:'EUR',open_cents:'30000',future_cents:'60000',credit_cents:'0'}]});
 console.log('PASS signed website HTTP ingestion, retry identity, Backstage scope and confirmed payment totals');
 const plan=await (await call('/api/city/mydata/sync')).json();
 assert.equal(plan.plan,null);
 await call('/api/city/mydata/sync',{body:{enabled:true,version:0},status:409});
 const createOffer=async(label='Demo')=>{
   const p='/api/city/proposals';
   const created=await (await call(p,{body:{key:randomUUID(),client_id:clientId,title:'Staging offer',
    expires_on:'2032-01-30',description:'<b>Test</b>',rate:'24',intro:'Intro',sections:[{title:'Terms',body:'Terms',required:true}],items:[{label,amount:'5000.00'}]}})).json();
   const list=await (await call(p)).json();
   assert.equal(list.canSend,false);
   const offer=list.offers.find(row=>row.id===created.id);
   assert.equal(new URL(offer.link).origin,origin);
   await smsPreview('offer',offer.id,offer.link);
   return offer.link;
 };
 for(const decision of ['accepted','rejected']){
   const url=await createOffer();
   const view=await fetch(url);
   assert.equal(view.status,200);
   assert.match(view.headers.get('cache-control')||'',/no-store/);
   assert.ok((await view.text()).includes('&lt;b&gt;Test&lt;/b&gt;'));
   assert.equal((await fetch(tamper(url))).status,404);
   const respond=(source,confirm)=>fetch(url,{method:'POST',headers:{origin:source,'content-type':'application/x-www-form-urlencoded'},
     body:new URLSearchParams({decision,confirm,name:'Staging Customer',count:'6',term0:'yes'}).toString()});
   assert.equal((await respond('https://example.test','yes')).status,404);
   assert.equal((await respond(origin,'no')).status,400);
   assert.equal((await respond(origin,'yes')).status,200);
   assert.equal((await respond(origin,'yes')).status,404);
   assert.equal((await fetch(url)).status,404);
   if(decision==='accepted'){
     const state=await getWorkspace();
     const agreements=state.agreements.filter(a=>a.source_offer&&a.title==='Staging offer');
     assert.equal(agreements.length,1);
     assert.ok(agreements[0].finalized_at);
     const rows=state.receivables.filter(r=>r.agreement_id===agreements[0].id).sort((a,b)=>a.ordinal-b.ordinal);
     assert.deepEqual(rows.map(r=>r.amount_cents),['124000','124000','93000','93000','93000','93000']);
     assert.equal(rows[0].issued_on,agreements[0].agreed_on);
     assert.ok(rows[0].payment_url);
     for(const row of rows.slice(1)) assert.equal(row.request_id,null);
     const received=await expectMail(agreementSubject,'proforma.pdf','/api/city/financial/documents/'+rows[0].document_id,proformaMail.Subject);
     assert.ok(received.HTML.includes(rows[0].payment_url));
     assert.ok(received.HTML.includes('#D4FF00'));
   }
 }
 console.log('PASS payment link and PDF integrity, signed offer acceptance, rejection and replay protection');
 const {checkLayouts}=await import('./city-layout-check.mjs');
 await checkLayouts({origin,clientId,cookies,payment:first.payment_url,offer:await createOffer('X'.repeat(100))});
}

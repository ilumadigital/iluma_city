import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { registerHooks } from 'node:module';
import { createHash,createHmac,randomUUID } from 'node:crypto';
import pg from 'pg';

registerHooks({resolve(specifier,context,next) {
  if (specifier==='server-only') return {shortCircuit:true,url:'data:text/javascript,export {}'};
  if (specifier.startsWith('@/')) return next(new URL('../'+specifier.slice(2)+'.ts',import.meta.url).href,context);
  if (specifier.startsWith('./city-')&&!specifier.endsWith('.ts')) return next(specifier+'.ts',context);
  return next(specifier,context);
},load(url,context,next) {
  if (url.startsWith('file:')&&url.endsWith('.ts')) {
    const source=ts.transpileModule(readFileSync(new URL(url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ESNext,module:ts.ModuleKind.ESNext}}).outputText;
    return {shortCircuit:true,format:'module',source};
  }
  return next(url,context);
}});

const {applyFinancialAction,readFinancialWorkspace} = await import('../lib/city-financial-db.ts');
const {financialAction} = await import('../lib/city-financial-actions.ts');
const host = process.env.PGHOST;
if (!['localhost','127.0.0.1'].includes(host) || process.env.PGDATABASE!=='iluma_city_test')
  throw new Error('Use an isolated local iluma_city_test PostgreSQL database with the existing CRM migrations.');
const owner = new pg.Client();
const writer = new pg.Pool();
const org=randomUUID();
const user='integration-finance';
const salesperson='integration-sales';
const created=randomUUID();
await owner.connect();
try {
  await owner.query('INSERT INTO city_crm.organizations (id,name) VALUES ($1,$2)',[org,'Financial test workspace']);
  await owner.query('INSERT INTO city_crm.members (organization_id,auth_user_id,role) VALUES ($1,$2,$3),($1,$4,$5)',
    [org,user,'finance',salesperson,'sales']);
  await owner.query('INSERT INTO city_crm.clients (organization_id,id,name,email) VALUES ($1,$2,$3,$4)',[org,created,'Synthetic client','demo@example.test']);
  const inContext = async (fn,actor=user) => {
    const conn=await writer.connect();
    try {
      await conn.query('BEGIN');
      await conn.query('SET LOCAL ROLE city_crm_runtime');
      await conn.query("SELECT set_config('app.city_org_id',$1,true),set_config('app.city_user_id',$2,true)",[org,actor]);
      const result=await fn(conn);
      await conn.query('COMMIT');
      return result;
    } catch (issue) {await conn.query('ROLLBACK');throw issue;}
    finally {conn.release();}
  };
  const {pushFacts}=await import('../lib/city-push-events.ts');
  const factsFor=(key,actor=user)=>inContext(db=>pushFacts(db,org,key),actor);
  const {deleteFinancialRecord:removeRecord}=await import('../lib/city-record-deletion.ts');
  const removalCheck=fn=>inContext(async db=>{
    await db.query('SAVEPOINT deletion_checks');
    await fn(db);
    await db.query('ROLLBACK TO SAVEPOINT deletion_checks');
  });
  const {listWork,saveWork,meetingCard,orderWork,deleteTodo}=await import('../lib/city-work.ts');
  const {leadRows}=await import('../lib/city-lead-import.ts');
  assert.equal(leadRows('Επιχείρηση;Πόλη;Τηλέφωνο;Πηγή\n'+Array.from({length:100},(_,i)=>'"Business;'+i+'";Athens;;CSV').join('\n')).length,100);
  assert.throws(()=>leadRows('company_name;city;phone;source\n;;;'));
  await inContext(db=>db.query("INSERT INTO city_crm.work_profiles (organization_id,display_name,call_target) VALUES($1,'Staff',12) ON CONFLICT(organization_id,user_id) DO UPDATE SET display_name=EXCLUDED.display_name,call_target=EXCLUDED.call_target",[org]),salesperson);
  const item={id:randomUUID(),title:'Synthetic task',kind:'to-do',version:0,assignee:salesperson,client_id:created,priority:1,stage:'Εκκρεμεί',due_at:'2026-03-26T14:00'};
  const work=(input)=>inContext(db=>saveWork(db,org,input),salesperson);
  const todo=(archive=false)=>inContext(db=>listWork(db,org,salesperson,'sales','to-do',archive),salesperson);
  {
    for(const archived of [false,true]){
      const id=randomUUID();
      await work({...item,id});
      if(archived)await work({...item,id,archived:true,version:1});
      const removeTask=(args={})=>inContext(db=>deleteTodo(db,org,{
        id,version:archived?2:1,reason:'  demo  ',...args,
      }),salesperson);
      await assert.rejects(removeTask({reason:'  '}),/Αιτιολογία/);
      await assert.rejects(removeTask({version:10}),{status:409});
      await Promise.all([removeTask(),removeTask()]);
      assert.equal((await todo()).items.length,0);
      assert.equal((await todo(true)).items.length,0);
      await assert.rejects(work({...item,id,version:archived?3:2}));
      const audit=await owner.query('SELECT reason,actor FROM city_crm.todo_deletions WHERE organization_id=$1 AND target=$2',[org,id]);
      assert.deepEqual(audit.rows,[{reason:'demo',actor:salesperson}]);
    }
    console.log('PASS removing active and archived tasks, reason, stale versions, retries and audit');
  }
  await work(item);
  assert.equal((await todo()).target,12);
  assert.equal((await todo()).items[0].due_at,item.due_at);
  await assert.rejects(work(item));
  await assert.rejects(work({...item,id:randomUUID(),client_id:randomUUID()}));
  await assert.rejects(work({...item,id:randomUUID(),stage:'Άγνωστο'}));
  const edits=await Promise.allSettled([work({...item,version:1,stage:'Σε εξέλιξη'}),work({...item,version:1,stage:'Ολοκληρώθηκε'})]);
  assert.equal(edits.filter(r=>r.status==='fulfilled').length,1);
  await work({...item,version:2,archived:true});
  assert.equal((await todo()).items.length,0);
  assert.equal((await todo(true)).items.length,1);
  await work({...item,version:3,archived:false});
  assert.equal((await todo()).items[0].version,4);
  const history=await inContext(db=>db.query('SELECT version FROM city_crm.work_history WHERE item_id=$1',[item.id]));
  assert.equal(history.rowCount,4);
  console.log('PASS work profiles, CSV, scoped links, concurrent edits, archive, restore and history');
  const act = (action,key=randomUUID()) => inContext(db=>applyFinancialAction(db,org,user,key,financialAction({clientId:created,...action})));
  const workspace = actor => inContext(db=>readFinancialWorkspace(db,org,created,0),actor);
  const form={action:'save',title:'Test agreement',agreedOn:'2026-12-01',currency:'EUR',amount:'3000',vat:'0',vatIncluded:true,
    recipientEmail:'demo@example.test',installments:[{label:'Start',basis:'percent',value:'40'},{label:'Milestone',basis:'percent',value:'30'},
      {label:'Handover',basis:'percent',value:'30',activateOn:'2026-12-03'}]};
  const {readFinancialOverview}=await import('../lib/city-financial-overview.ts');
  await inContext(async db=>{
    await db.query('SAVEPOINT contact_defaults');
    const post=values=>applyFinancialAction(db,org,user,randomUUID(),financialAction({clientId:created,...values}));
    const saved=await post({...form,recipientEmail:'',intent:'finalize',deliveryEmail:'once@example.test'});
    assert.equal(saved.recipient_email,null);
    const [first,second,third]=(await readFinancialWorkspace(db,org,created,0)).receivables;
    await post({action:'activate',receivableId:second.id,deliveryEmail:'other@example.test'});
    await post({action:'activate',receivableId:third.id});
    const receipt={action:'collect',method:'cash',amount:'2',currency:'EUR',receivedOn:'2026-01-08',sendReceipt:true};
    await post({...receipt,receivableId:first.id,deliveryEmail:'receipt@example.test'});
    await post({...receipt,receivableId:second.id});
    await post({...receipt,method:'bank_transfer',receivedOn:'2000-01-01',deliveryEmail:'quiet@example.test'});
    await assert.rejects(async()=>post({...receipt,deliveryEmail:'one@example.test,two@example.test'}),/email/);
    const queued=await db.query('SELECT recipient FROM city_crm.financial_email_queue WHERE organization_id=$1 ORDER BY recipient',[org]);
    assert.deepEqual(queued.rows.map(row=>row.recipient),['demo@example.test','demo@example.test','once@example.test','other@example.test','receipt@example.test']);
    assert.equal((await db.query('SELECT email FROM city_crm.clients WHERE id=$1',[created])).rows[0].email,'demo@example.test');
    await db.query('ROLLBACK TO SAVEPOINT contact_defaults');
  });
  console.log('PASS client email fallback, one-time request and receipt addresses, silent old transfer');
  await inContext(async db=>{
    await db.query('SAVEPOINT dashboard_revenue');
    const post=values=>applyFinancialAction(db,org,user,randomUUID(),financialAction({clientId:created,...values}));
    const forecast=async(days=30)=>(await readFinancialOverview(db,org,days)).forecast;
    const project={...form,intent:'finalize',noEmail:true,installments:[
      form.installments[0],form.installments[1],{...form.installments[2],dueOn:'2032-01-19'}
    ]};
    await post({...project,intent:'draft'});
    assert.deepEqual(await forecast(),[]);
    await post(project);
    const pending=(await readFinancialWorkspace(db,org,created,0)).receivables[1];
    // The undated active first installment is already in open balances. The third has a due date.
    const [eur]=await forecast(7);
    assert.equal(eur.undated_cents,'210000');
    assert.equal(eur.undated_project_cents,'90000');
    const other=await post({...form,intent:'finalize',currency:'USD',noEmail:true});
    const payment=await post({action:'collect',method:'cash',amount:'100.25',currency:'EUR',
      receivedOn:'2026-12-05',receivableId:pending.id,sendReceipt:false});
    assert.deepEqual((await forecast(365)).map(row=>[row.currency,row.undated_project_cents]),
      [['EUR','79975'],['USD','180000']]);
    await post({action:'reverse',paymentId:payment.paymentId,reason:'Synthetic',receivedOn:'2026-12-06'});
    assert.equal((await forecast())[0].undated_project_cents,'90000');
    await post({action:'activate',receivableId:pending.id});
    assert.equal((await forecast())[0].undated_project_cents,'0');
    await db.query("INSERT INTO city_crm.office_events(organization_id,kind,target,state) VALUES($1,'archive',$2,'hidden')",[org,other.id]);
    assert.deepEqual((await forecast()).map(row=>row.currency),['EUR']);
    await db.query('ROLLBACK TO SAVEPOINT dashboard_revenue');
  });
  console.log('PASS Revenue counts only outstanding undated future installments by currency');
  const {mock}=await import('node:test');
  const {depositCutoff,isOldDeposit}=await import('../lib/city-deposit-date.ts');
  assert.equal(depositCutoff(new Date('2026-12-21T21:59:59Z')),'2026-12-18');
  assert.equal(depositCutoff(new Date('2026-12-21T22:00:00Z')),'2026-12-19');
  assert.equal(depositCutoff(new Date('2026-03-29T21:00:00Z')),'2026-03-27');
  assert.equal(depositCutoff(new Date('2026-10-25T22:00:00Z')),'2026-10-23');
  assert.equal(depositCutoff(new Date('2027-01-01T10:00:00Z')),'2026-12-29');
  assert.equal(isOldDeposit('2026-12-20','2026-12-19',new Date('2026-12-22T08:00:00Z')),true);
  mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-22T08:00:00Z')});
  try {
    await inContext(async db=>{
      await db.query('SAVEPOINT historical_installments');
      const post=(values,key=randomUUID())=>applyFinancialAction(db,org,user,key,financialAction({clientId:created,...values}));
      const dates=['2026-12-01','2026-12-21','2026-12-22'];
      const installments=form.installments.map((item,i)=>({...item,activateOn:null,receivedOn:dates[i]}));
      const input={...form,historical:true,noEmail:false,intent:'draft',installments};
      for(const invalid of [{receivedOn:null},{receivedOn:'2026-12-23'},{dueOn:dates[2]},{activateOn:dates[1]}]){
        await assert.rejects(async()=>post({...input,installments:[...installments.slice(0,2),{...installments[2],...invalid}]}));
      }
      await assert.rejects(async()=>post({...input,historical:false}),/παλιά συμφωνία/);
      const draft=await post(input);
      assert.deepEqual(draft.draft_plan.map(row=>row.receivedOn),dates);
      assert.equal((await readFinancialWorkspace(db,org,created,0)).payments.length,0);
      const finalize={...input,intent:'finalize',id:draft.id,version:draft.version};
      const key=randomUUID();
      const saved=await post(finalize,key);
      assert.deepEqual(await post(finalize,key),saved);
      const view=await readFinancialWorkspace(db,org,created,0);
      assert.equal(view.payments.length,3);
      assert.equal((await db.query("SELECT target FROM city_crm.office_events WHERE organization_id=$1 AND kind='invoice' AND target=ANY($2::uuid[])",[org,view.payments.map(p=>p.id)])).rowCount,0);
      assert.deepEqual(view.receivables.map(r=>[r.last_received_on,r.paid_cents,r.request_id,r.due_on]),
        dates.map((day,i)=>[day,i===0?'120000':'90000',null,null]));
      assert.equal(view.totals[0].collected_cents,'300000');
      assert.equal(view.totals[0].open_cents,'0');
      assert.equal(view.totals[0].future_cents,'0');
      assert.ok(view.payments.every(p=>p.document_id&&p.method==='bank_transfer'&&p.amount_cents===p.allocated_cents));
      for(const table of ['financial_payment_requests','financial_public_links','financial_email_queue']){
        assert.equal((await db.query('SELECT 1 FROM city_crm.'+table+' WHERE organization_id=$1',[org])).rowCount,0);
      }
      const last=view.receivables[2];
      await post({action:'reverse',paymentId:view.payments.find(p=>p.received_on===dates[2]).id,reason:'Synthetic',receivedOn:dates[2]});
      await assert.rejects(async()=>post({action:'activate',receivableId:last.id}),/παλιά συμφωνία/);
      await post({action:'collect',method:'bank_transfer',amount:'900',currency:'EUR',receivedOn:dates[2],receivableId:last.id,sendReceipt:true});
      await post({...input,intent:'finalize',installments:[{label:'Single',basis:'percent',value:'100',receivedOn:dates[1]}]});
      assert.equal((await db.query('SELECT 1 FROM city_crm.financial_email_queue WHERE organization_id=$1',[org])).rowCount,0);
      await db.query('ROLLBACK TO SAVEPOINT historical_installments');
    });
    console.log('PASS historical installments, draft, dates, retry, reversal and no mail');
    await inContext(async db=>{
      await db.query('SAVEPOINT prior_deposit');
      const post=(values,key=randomUUID())=>applyFinancialAction(db,org,user,key,financialAction({clientId:created,...values}));
      const submit={...form,intent:'finalize',noEmail:false,priorDeposit:{amount:'558,00',receivedOn:'2026-12-19'}};
      await assert.rejects(async()=>post({...submit,intent:'draft'}),/οριστικοποίηση/);
      await assert.rejects(async()=>post({...submit,priorDeposit:{amount:'0',receivedOn:'2026-12-19'}}),/Ποσό/);
      await assert.rejects(async()=>post({...submit,priorDeposit:{amount:'1',receivedOn:'2026-12-20'}}),{status:400});
      const key=randomUUID();
      const saved=await post(submit,key);
      assert.deepEqual(await post(submit,key),saved);
      const view=await readFinancialWorkspace(db,org,created,0);
      assert.equal(view.agreements.length,1);
      assert.equal(view.payments.length,1);
      assert.equal(view.payments[0].id,saved.depositPaymentId);
      assert.equal(view.payments[0].received_on,'2026-12-19');
      assert.equal(view.totals[0].collected_cents,'55800');
      assert.equal(view.totals[0].open_cents,'64200');
      const queued=async()=> (await db.query('SELECT id FROM city_crm.financial_email_queue WHERE organization_id=$1',[org])).rowCount;
      assert.equal(await queued(),0);
      assert.equal((await db.query('SELECT id FROM city_crm.financial_documents WHERE organization_id=$1',[org])).rowCount,2);
      assert.equal((await db.query("SELECT target FROM city_crm.office_events WHERE organization_id=$1 AND kind='invoice' AND target=$2",[org,saved.depositPaymentId])).rowCount,1);
      const manual={action:'collect',method:'bank_transfer',amount:'1',currency:'EUR',sendReceipt:true};
      for(const day of ['2026-12-19','2025-01-01']){
        const result=await post({...manual,receivedOn:day});
        assert.ok(result.documentId && result.oldDeposit);
      }
      assert.equal(await queued(),0);
      for(const day of ['2026-12-20','2026-12-21','2026-12-22'])await post({...manual,receivedOn:day});
      assert.equal(await queued(),3);
      await post({...manual,receivedOn:'2026-12-22',sendReceipt:false});
      assert.equal(await queued(),3);
      await db.query('ROLLBACK TO SAVEPOINT prior_deposit');
    });
  } finally {mock.timers.reset()}
  console.log('PASS historical agreement deposit, atomic retry, receipt PDF record, invoice task, Athens calendar cutoff and recent opt-in');
  const draft=await act({...form,intent:'draft'});
  assert.equal((await workspace()).receivables.length,0);
  const key=randomUUID();
  const finalized=await act({...form,intent:'finalize',id:draft.id,version:draft.version},key);
  assert.deepEqual(await act({...form,intent:'finalize',id:draft.id,version:draft.version},key),finalized);
  await assert.rejects(act({...form,intent:'finalize',title:'Edited',id:draft.id,version:draft.version},key),{status:409});
  let data=await workspace();
  assert.deepEqual(data.receivables.map(row=>[row.amount_cents,Boolean(row.request_id)]),
    [['120000',true],['90000',false],['90000',false]]);
  assert.equal((await workspace(salesperson)).agreements.length,0);
  const [first,second]=data.receivables;
  const collect={action:'collect',currency:'EUR',method:'bank_transfer',receivedOn:'2026-12-05',receivableId:first.id};
  const partial=await act({...collect,amount:'500'});
  assert.equal(partial.allocatedCents,'50000');
  const doubleKey=randomUUID();
  const entries=await Promise.all([act({...collect,amount:'1000'},doubleKey),act({...collect,amount:'1000'},doubleKey)]);
  assert.deepEqual(entries[0],entries[1]);
  assert.equal(entries[0].creditCents,'30000');
  data=await workspace();
  assert.equal(data.totals[0].collected_cents,'150000');
  assert.equal(data.totals[0].open_cents,'0');
  await act({action:'allocate',amount:'300',paymentId:entries[0].paymentId,receivableId:second.id});
  const request=await act({action:'activate',receivableId:second.id});
  await act({action:'reverse',paymentId:entries[0].paymentId,reason:'Synthetic reversal',receivedOn:'2026-12-07'});
  data=await workspace();
  assert.equal(data.payments.length,3);
  assert.equal(data.totals[0].credit_cents,'0');
  assert.equal(data.totals[0].open_cents,'160000');
  assert.equal(data.receivables[1].request_id,request.requestId);
  assert.equal(data.receivables[1].paid_cents,'0');
    const result=await inContext(db=>db.query("SELECT kind, snapshot->>'amountCents' AS amount FROM city_crm.financial_documents WHERE organization_id=$1 ORDER BY kind,amount",[org]));
    assert.deepEqual(result.rows.map(row=>[row.kind,row.amount]),[
      ['collection_receipt','100000'],['collection_receipt','50000'],['proforma','120000'],['proforma','90000']]);
  const { getFinancialDocument,persistDocumentPdf,documentSettingsInput,issuerHeaderLines,readDocumentSettings } =
    await import('../lib/city-financial-documents.ts');
  const { claimFinancialEmail,sendFinancialEmail,finishFinancialEmail,sendTestPaymentLink,testPaymentLinkConfig,previewFinancialEmail } = await import('../lib/city-financial-mail.ts');
  const { saveBankAccount,bankAccounts,bankUploadEnabled,validatedBankPdf,submitBankTransfer,listBankSubmissions,reviewBankSubmission,getBankPdf } =
    await import('../lib/city-bank-transfers.ts');
  const {paymentPortalConfig,verifyPaymentLink,readPublicRequest} = await import('../lib/city-payment-links.ts');

  process.env.CITY_FINANCIAL_AUTOMATION_ORG=org;
  process.env.CITY_FINANCIAL_AUTOMATION_ACTOR=user;
  process.env.CITY_PAYMENT_LINK_KEY='c'.repeat(64);
  process.env.CITY_PAYMENT_PORTAL_ORIGIN='https://payments.example.test';
  const config=paymentPortalConfig();
  await inContext(async db=>{
    await db.query('SAVEPOINT manual_installment');
    const post=(input,key=randomUUID())=>applyFinancialAction(db,org,user,key,financialAction({clientId:created,...input}));
    const saved=await post({...form,amount:'2480',intent:'finalize',priorDeposit:{amount:'620',receivedOn:'2025-01-01'},
      installments:[{label:'Deposit',basis:'percent',value:'25'},{label:'Balance',basis:'percent',value:'75',dueOn:'2026-12-31'}]});
    const rows=async()=> (await readFinancialWorkspace(db,org,created,0)).receivables.filter(r=>r.agreement_id===saved.id);
    const [paid,open]=await rows();
    await post({action:'activate',receivableId:open.id,noEmail:true});
    const current=(await rows())[1];
    assert.equal(current.email_status,null);
    assert.ok(current.payment_url);
    const {validateSmsLink}=await import('../lib/city-sms-links.ts');
    const link=await validateSmsLink(db,org,'sms-payment',current.request_id,current.payment_url);
    assert.equal(link.fields.amount,'1.860,00 €');
    assert.equal(link.fields.installment,'Balance');
    assert.equal(link.fields.due,'31/12/2026');
    const send={action:'email_installment',receivableId:current.id,documentId:current.document_id,
      previous:null,remaining:'186000',deliveryEmail:'once@example.test'};
    await assert.rejects(post({...send,receivableId:paid.id,documentId:paid.document_id}),{status:409});
    await assert.rejects(post({...send,remaining:'1'}),{status:409});
    const key=randomUUID();
    const res=await post(send,key);
    assert.deepEqual(await post(send,key),res);
    assert.equal(res.documentId,current.document_id);
    assert.equal(res.requestId,current.request_id);
    await assert.rejects(post(send),{status:409});
    await assert.rejects(post({...send,previous:res.emailId}),{status:409});
    assert.equal((await rows())[1].email_status,'queued');
    const job=await claimFinancialEmail(db,org,'finance@example.test',undefined,res.emailId);
    assert.equal(job.status,'send');
    assert.deepEqual(job.envelope.to,['once@example.test']);
    assert.ok(job.envelope.text.includes(current.payment_url));
    assert.ok(job.pdf.length>0);
    await finishFinancialEmail(db,org,job,{ok:true,providerId:'offline'});
    assert.equal((await rows())[1].email_status,'sent');
    const retry=await post({...send,previous:res.emailId});
    await post({action:'collect',receivableId:current.id,amount:'1860',method:'cash',currency:'EUR',receivedOn:'2025-01-03'});
    assert.equal((await claimFinancialEmail(db,org,'finance@example.test',undefined,retry.emailId)).status,'skipped');
    await db.query('ROLLBACK TO SAVEPOINT manual_installment');
  });
  console.log('PASS unpaid active installment email, link, SMS fields, idempotency, PDF, suppression after payment');
  const linkData=(await workspace()).receivables[0];
  const token=linkData.payment_url.split('/').pop();
  const nonce=verifyPaymentLink(token,config);
  assert.ok(nonce);
  assert.equal(verifyPaymentLink(token+'A',config),null);
  const pdf=await inContext(async db=>persistDocumentPdf(db,org,await getFinancialDocument(db,org,linkData.document_id)));
  assert.equal(pdf.toString('latin1',0,5),'%PDF-');
  assert.ok(pdf.length>512);
  // ILUMA Digital Agency's original 404×170 mark belongs on client PDFs, not the square app icon.
  assert.match(pdf.toString('latin1'),/\/Subtype \/Image[^>]*\/Width 404[^>]*\/Height 170/);
  assert.deepEqual((await inContext(db=>getFinancialDocument(db,org,linkData.document_id))).pdf,pdf);
  const proformaForPreview=await inContext(db=>getFinancialDocument(db,org,linkData.document_id));
  const brandedPreview=previewFinancialEmail({...proformaForPreview,snapshot:{
    ...proformaForPreview.snapshot,projectTitle:'<strong>Synthetic project</strong>'
  }},'demo@example.test');
  assert.ok(brandedPreview.html.includes('ilumadigitalagencyblk.png'));
  assert.doesNotMatch(brandedPreview.html,/iluma-city-(wh|blk)/);
  assert.ok(brandedPreview.html.includes('&lt;strong&gt;Synthetic project&lt;/strong&gt;'));
  assert.ok(!brandedPreview.html.includes('<strong>Synthetic project</strong>'));
  assert.ok(!brandedPreview.html.includes('class="cta" href='));
  const receiptForPreview=await inContext(db=>getFinancialDocument(db,org,partial.documentId));
  assert.equal(receiptForPreview.snapshot.relatedProforma,proformaForPreview.number);
  assert.equal(receiptForPreview.snapshot.remainingCents,'70000');
  const invoiceNotice='Το τιμολόγιό σας θα αποσταλεί με ξεχωριστό email εντός 48 ωρών.';
  const receiptPreview=previewFinancialEmail(receiptForPreview,null);
  for (const body of [receiptPreview.html,receiptPreview.text]) {
    assert.equal(body.split(invoiceNotice).length,2);
    assert.ok(body.indexOf(invoiceNotice)<body.indexOf('Ευχαριστούμε για τη συνεργασία.'));
  }
  assert.ok(receiptPreview.html.includes('Ημερομηνία είσπραξης'));
  assert.ok(receiptPreview.html.indexOf('Ημερομηνία είσπραξης')<receiptPreview.html.indexOf(invoiceNotice));
  for (const mail of [brandedPreview,previewFinancialEmail(proformaForPreview,null,true)]) {
    assert.ok(!mail.html.includes(invoiceNotice) && !mail.text.includes(invoiceNotice));
  }
  const defaults=(await inContext(db=>readDocumentSettings(db,org))).configuration;
  const issuer=documentSettingsInput({...defaults,issuerVat:'GR 123456789',issuerRegistry:' 001234 56789 ',
    issuerAddress:'Synthetic Street 1',issuerPhone:'+30 210 000 0000',issuerEmail:'office@example.test',
    issuerAccountingEmail:'accounts@example.test'});
  const customized=documentSettingsInput({...issuer,mailRequest:'<em>Sample</em>',mailReminderSubject:'Reminder',renewalSchedule:'0,10,10',reminderTime:'10:15'});
  assert.equal(customized.renewalSchedule,'10,0');
  assert.throws(()=>documentSettingsInput({...issuer,reminderTime:'24:61'}));
  assert.throws(()=>documentSettingsInput({...issuer,mailRequestSubject:'Title\nBcc: other'}));
  const mailFixture={...proformaForPreview,snapshot:{...proformaForPreview.snapshot,settings:customized}};
  assert.ok(previewFinancialEmail(mailFixture,null).html.includes('&lt;em&gt;Sample&lt;/em&gt;'));
  assert.ok(previewFinancialEmail(mailFixture,null,true).subject.startsWith('Reminder '));
  assert.equal(issuer.issuerVat,'123456789');
  assert.equal(issuer.issuerRegistry,'00123456789');
  assert.throws(()=>documentSettingsInput({...issuer,issuerEmail:'wrong'}));
  assert.throws(()=>documentSettingsInput({...issuer,issuerVat:'123'}));
  assert.equal(documentSettingsInput({ ...issuer, issuerVat:undefined },issuer).issuerVat,'123456789');
  assert.equal(documentSettingsInput({ ...issuer, issuerVat:'' },issuer).issuerVat,'');
  assert.ok(issuerHeaderLines(issuer).includes('ΑΦΜ: 123456789'));
  assert.ok(issuerHeaderLines({...defaults,issuerDetails:'Legacy issuer text'}).includes('Legacy issuer text'));
  const contactPreview=previewFinancialEmail({...proformaForPreview,snapshot:{
    ...proformaForPreview.snapshot,settings:issuer
  }},'demo@example.test');
  assert.ok(contactPreview.html.includes('mailto:accounts@example.test'));
  assert.ok(contactPreview.text.includes('accounts@example.test'));
  await inContext(db=>db.query(
    'INSERT INTO city_crm.financial_document_settings (organization_id,configuration) VALUES ($1,$2)',
    [org,JSON.stringify(issuer)]));
  await inContext(db=>saveBankAccount(db,org,{action:'create',name:'Demo Bank',beneficiary:'Demo',iban:'GB82 WEST 1234 5698 7654 32',currency:'EUR'}));
  const [bank]=await inContext(db=>bankAccounts(db,org,'EUR'));
  const fields=new FormData();
  fields.append('bank',bank.id);
  await assert.rejects(inContext(db=>submitBankTransfer(db,org,nonce,fields,pdf)),/Δηλωθέν ποσό/);
  fields.append('amount','125.05');
  fields.append('date','2026-12-07');
  const uploadVars=['CITY_FINANCIAL_BANK_UPLOAD_ENABLED','CITY_FINANCIAL_CLAMD_SOCKET'];
  const priorUploadVars=uploadVars.map(key=>process.env[key]);
  try {
    const {scannerStatus}=await import('../lib/city-bank-transfers.ts');
    process.env.CITY_FINANCIAL_CLAMD_SOCKET='/tmp/invalid.sock';
    process.env.CITY_FINANCIAL_BANK_UPLOAD_ENABLED='true';
    assert.equal(bankUploadEnabled(),false);
    assert.equal(await scannerStatus(),'invalid');
    process.env.CITY_FINANCIAL_CLAMD_SOCKET='/run/clamav/ci-nonexistent.sock';
    assert.equal(await scannerStatus(),'unavailable');
    delete process.env.CITY_FINANCIAL_CLAMD_SOCKET;
    assert.equal(await scannerStatus(),'unset');
    process.env.CITY_FINANCIAL_BANK_UPLOAD_ENABLED='false';
    const proof=new File([pdf],'proof.pdf',{type:'application/pdf'});
    await assert.rejects(validatedBankPdf(proof),{status:503});
    process.env.CITY_FINANCIAL_BANK_UPLOAD_ENABLED='true';
    assert.equal(bankUploadEnabled(),true);
    assert.deepEqual(await validatedBankPdf(proof),pdf);
    await assert.rejects(validatedBankPdf(new File(['%PDF-fake\n%%EOF'],'fake.pdf',{type:'application/pdf'})),/PDF/);
  } finally {
    for (const [index,key] of uploadVars.entries()) {
      if (priorUploadVars[index]===undefined) delete process.env[key];
      else process.env[key]=priorUploadVars[index];
    }
  }
  assert.equal((await inContext(db=>submitBankTransfer(db,org,nonce,fields,pdf))).created,true);
  assert.equal((await inContext(db=>submitBankTransfer(db,org,nonce,fields,pdf))).created,false);
  assert.equal((await workspace()).totals[0].collected_cents,'50000');
  const [pending]=(await inContext(db=>listBankSubmissions(db,org,0))).submissions;
  const {lockPaymentChoice}=await import('../lib/city-payment-links.ts');
  assert.deepEqual(await inContext(db=>lockPaymentChoice(db,org,linkData.request_id)),{bank:true,card:false});
  assert.equal(pending.state,'pending');
  assert.equal(pending.declared_cents,'12505');
  const removeProof={id:pending.id,kind:'deposit',reason:'demo',state:'pending'};
  await removalCheck(async db=>{
    await removeRecord(db,org,removeProof);
    await removeRecord(db,org,removeProof);
    assert.ok(!(await listBankSubmissions(db,org,0)).submissions.some(s=>s.id===pending.id));
    assert.equal(await getBankPdf(db,org,user,pending.id),null);
    assert.equal(await pushFacts(db,org,'deposit:'+pending.id),undefined);
    assert.deepEqual(await lockPaymentChoice(db,org,linkData.request_id),{bank:false,card:false});
    assert.equal((await readFinancialWorkspace(db,org,created,0)).totals[0].collected_cents,'50000');
  });
  assert.deepEqual(await factsFor('deposit:'+pending.id),{
    company:'Synthetic client',project:'Test agreement',amountCents:'12505',currency:'EUR'
  });
  assert.equal(await factsFor('deposit:'+pending.id,salesperson),undefined);
  assert.equal((await inContext(db=>getBankPdf(db,org,user,pending.id))).status,200);
  const confirmation={id:pending.id,action:'confirm',amount:'115',receivedOn:'2026-12-07',sendReceipt:true};
  // A backdated deposit still confirms successfully with no email job.
  mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-10T12:00:00Z')});
  let confirmations;
  try {
    for(const day of ['2026-12-07','2026-12-10']){
      await inContext(async db=>{
        await db.query('SAVEPOINT backdated_bank');
        const result=await reviewBankSubmission(db,org,user,{...confirmation,receivedOn:day});
        assert.equal(result.oldDeposit,true);
        const [proof]=(await listBankSubmissions(db,org,0)).submissions;
        assert.equal(proof.state,'confirmed');
        assert.ok(proof.receipt_id);
        assert.equal(proof.receipt_email_status,null);
        assert.equal((await db.query('SELECT id FROM city_crm.financial_email_queue WHERE organization_id=$1 AND document_id=$2',[org,proof.receipt_id])).rowCount,0);
        await db.query('ROLLBACK TO SAVEPOINT backdated_bank');
      });
    }
    // Keep the existing mail/retry scenario within two days of its fixed deposit date.
    mock.timers.setTime(Date.parse('2026-12-09T12:00:00Z'));
    confirmations=await Promise.allSettled([
      inContext(db=>reviewBankSubmission(db,org,user,confirmation)),
      inContext(db=>reviewBankSubmission(db,org,user,confirmation))
    ]);
  } finally {mock.timers.reset()}
  assert.equal(confirmations.filter(result=>result.status==='fulfilled').length,1);
  assert.equal(confirmations.filter(result=>result.status==='rejected'&&result.reason.status===409).length,1);
  assert.equal((await workspace()).totals[0].collected_cents,'61500');
  const invoiceCount=async source=>(await inContext(db=>db.query("SELECT target FROM city_crm.office_events WHERE organization_id=$1 AND kind='invoice' AND detail=$2",[org,source]))).rowCount;
  const {invoiceTasks}=await import('../lib/city-invoice-tasks.ts');
  const tasks=await inContext(db=>invoiceTasks(db,org));
  assert.equal(tasks.length,2);
  assert.equal(await factsFor('deposit:'+pending.id),undefined);
  const bankKey='payment:'+tasks.find(t=>t.amount_cents==='11500').target;
  assert.deepEqual(await factsFor(bankKey),{
    company:'Synthetic client',method:'bank_transfer',nexi:false,amountCents:'11500',currency:'EUR',project:'Test agreement'
  });
  assert.ok(tasks.every(t=>t.state==='open'));
  assert.ok(tasks.some(t=>t.target===partial.paymentId && t.vat!==null));
  assert.ok(tasks.some(t=>t.amount_cents==='11500'));
  assert.deepEqual(await inContext(db=>invoiceTasks(db,org),salesperson),[]);
  const {readReport}=await import('../lib/city-financial-reports.ts');
  const openReport=await inContext(db=>readReport(db,org,'remaining',2026,0,false));
  assert.equal(openReport.balances.find(row=>row.id===first.id).remaining,'58500');
  const annualReport=await inContext(db=>readReport(db,org,'year',2026,0,false));
  const {annualLedger}=await import('../lib/city-annual-ledger.ts');
  assert.deepEqual(await inContext(db=>annualLedger(db,org,2026),salesperson),[]);
  const {clientTimeline}=await import('../lib/city-financial-timeline.ts');
  const timeline=await inContext(db=>clientTimeline(db,org,created));
  assert.ok(timeline.some(r=>r.category==='request'&&r.remaining==='58500'));
  assert.ok(timeline.some(r=>r.category==='payment'));
  assert.equal((await inContext(db=>clientTimeline(db,org,created),salesperson)).length,0);
  const {costReport}=await import('../lib/city-financial-reports.ts');
  const costId=randomUUID();
  await inContext(db=>db.query("INSERT INTO city_crm.financial_costs(organization_id,id,kind,title,booked_on,currency,amount_cents) VALUES($1,$2,'expense','Hosting','2026-02-01','EUR',786)",[org,costId]));
  assert.equal((await inContext(db=>costReport(db,org,2026))).costs[0].cents,'786');
  assert.equal((await inContext(db=>costReport(db,org,2026),salesperson)).costs.length,0);
  await inContext(db=>db.query('UPDATE city_crm.financial_costs SET voided_at=now(),voided_by=$2 WHERE id=$1',[costId,user]));
  assert.equal((await inContext(db=>costReport(db,org,2026))).costs.length,0);
  console.log('PASS client timeline and annual expense, reversal and role isolation');
  const {rows:[asOf]}=await inContext(db=>db.query("SELECT (now() AT TIME ZONE 'Europe/Athens')::date::text AS today"));
  if(asOf.today>='2026-12-07'){
    assert.equal(annualReport.months.find(row=>row.month===12).collections,'61500');
    const [row]=await inContext(db=>annualLedger(db,org,2026));
    assert.equal(row.bank,'61500');
    assert.equal(row.nexi,'0');
    assert.equal(row.movements.filter(m=>m.kind==='bank').length,2);
  }
  assert.equal((await inContext(db=>readReport(db,org,'remaining',2026,0,false),salesperson)).balances.length,0);
  const reviewed=(await inContext(db=>listBankSubmissions(db,org,0))).submissions.find(row=>row.id===pending.id);
  assert.ok(reviewed.receipt_id);
  assert.equal(reviewed.receipt_email_status,'queued');
  {
    const id=reviewed.payment_id;
    assert.equal(reviewed.confirmed_cents,'11500');
    assert.equal(bankKey,'payment:'+id);
    const removePayment={kind:'payment',id,paidCents:'11500',confirmReversal:true,reason:'demo'};
    const attempt=(data,actor=user)=>inContext(db=>removeRecord(db,org,data),actor);
    await assert.rejects(attempt(removeProof),{status:409});
    await assert.rejects(attempt({...removeProof,state:'confirmed'}),{status:409});
    await assert.rejects(attempt({...removePayment,paidCents:'12505'}),{status:409});
    await assert.rejects(attempt({...removePayment,confirmReversal:false}),{status:409});
    await assert.rejects(attempt({...removePayment,reason:' '}),/Αιτιολογία/);
    await assert.rejects(attempt(removePayment,salesperson),{status:404});
    const task={kind:'invoice_task',id,reason:'test',state:'open'};
    await assert.rejects(attempt({...task,state:'done'}),{status:409});
    await removalCheck(async db=>{
      assert.ok(await pushFacts(db,org,'invoice:'+id));
      await removeRecord(db,org,task);
      await removeRecord(db,org,task);
      assert.ok(!(await invoiceTasks(db,org)).some(t=>t.target===id));
      assert.equal(await pushFacts(db,org,'invoice:'+id),undefined);
      assert.ok(await pushFacts(db,org,bankKey));
      assert.equal((await readFinancialWorkspace(db,org,created,0)).totals[0].collected_cents,'61500');
    });
    if(asOf.today>='2026-12-07')await removalCheck(async db=>{
      await removeRecord(db,org,removePayment);
      await removeRecord(db,org,removePayment);
      assert.equal(await pushFacts(db,org,bankKey),undefined);
      assert.equal(await pushFacts(db,org,'invoice:'+id),undefined);
      assert.ok(!(await invoiceTasks(db,org)).some(t=>t.target===id));
      assert.ok(!(await listBankSubmissions(db,org,0)).submissions.some(s=>s.id===pending.id));
      assert.equal(await getBankPdf(db,org,user,pending.id),null);
      const after=await readFinancialWorkspace(db,org,created,0);
      assert.ok(!after.payments.some(p=>p.id===id||p.reversed_payment_id===id));
      assert.equal(after.totals[0].collected_cents,'50000');
      const [row]=await annualLedger(db,org,2026);
      assert.equal(row.bank,'50000');
      assert.ok(!row.movements.some(m=>m.id===id));
      assert.equal((await readReport(db,org,'remaining',2026,0,false)).balances.find(r=>r.id===first.id).remaining,'70000');
      assert.equal((await db.query('SELECT finished_as FROM city_crm.financial_email_queue WHERE organization_id=$1 AND document_id=$2',[org,reviewed.receipt_id])).rows[0].finished_as,'suppressed');
    });
    console.log('PASS pending deposits, credited amount, independent invoice tasks, stale confirmation and reversal');
  }

  const mailFrom='Test <test@example.test>';
  await inContext(async db => {
    const { rows: [candidate] } = await db.query(
      'SELECT id, recipient FROM city_crm.financial_email_queue WHERE organization_id=$1 AND finished_as IS NULL AND next_attempt_at<=now() ORDER BY next_attempt_at,id LIMIT 1',
      [org]
    );
    assert.ok(candidate);
    const missing = await claimFinancialEmail(db,org,mailFrom,candidate.recipient,'00000000-0000-0000-0000-000000000000');
    assert.equal(missing.status,'empty');
    await db.query('SAVEPOINT targeted_email');
    const targeted = await claimFinancialEmail(db,org,mailFrom,candidate.recipient,candidate.id);
    assert.equal(targeted.status,'send');
    assert.equal(targeted.jobId,candidate.id);
    assert.equal(targeted.pdf.length,0);
    await db.query('ROLLBACK TO SAVEPOINT targeted_email');
  });
  const job=await inContext(db=>claimFinancialEmail(db,org,mailFrom));
  assert.equal(job.status,'send');
  const providerTimeout=await sendFinancialEmail(org,job,'test-only',()=>{
    return Promise.reject(new Error('Synthetic timeout'));
  });
  assert.equal(providerTimeout.retry,true);
  await inContext(db=>finishFinancialEmail(db,org,job,providerTimeout));
  await owner.query("UPDATE city_crm.financial_email_queue SET next_attempt_at=now()-interval '1 minute' WHERE id=$1",[job.jobId]);
  const again=await inContext(db=>claimFinancialEmail(db,org,mailFrom));
  assert.equal(again.jobId,job.jobId);
  assert.deepEqual(again.pdf,job.pdf);
  assert.deepEqual(again.envelope,job.envelope);
  const sent=await sendFinancialEmail(org,again,'test-only',async (uri,options)=>{
    assert.equal(uri,'https://api.resend.com/emails');
    assert.equal(options.headers['Idempotency-Key'],'city/'+org+'/'+job.jobId);
    assert.ok(JSON.parse(options.body).attachments[0].content);
    return Response.json({id:'synthetic-provider-id'});
  });
  await inContext(db=>finishFinancialEmail(db,org,again,sent));
  assert.equal((await owner.query('SELECT finished_as FROM city_crm.financial_email_queue WHERE id=$1',[job.jobId])).rows[0].finished_as,'sent');

  await act({action:'change_link',receivableId:linkData.id,intent:'revoke'});
  assert.equal(await inContext(db=>readPublicRequest(db,org,nonce)),null);
  await act({action:'change_link',receivableId:linkData.id,intent:'renew',days:30});
  const newLink=(await workspace()).receivables[0].payment_url;
  assert.notEqual(newLink,linkData.payment_url);
  assert.equal(await inContext(db=>readPublicRequest(db,org,nonce)),null);
  const admin='integration-owner';
  await owner.query("INSERT INTO city_crm.members (organization_id,auth_user_id,role) VALUES ($1,$2,'owner')",[org,admin]);
  process.env.CITY_SETTINGS_ENCRYPTION_KEY='d'.repeat(64);
  const {controlAutomation,controlState}=await import('../lib/city-automation.ts');
  assert.equal((await inContext(db=>controlState(db,org,true))).paused,false);
  await assert.rejects(inContext(db=>controlAutomation(db,org,'finance',{action:'pause',version:'0'})));
  await inContext(db=>controlAutomation(db,org,'owner',{action:'pause',version:'0'}),admin);
  const stopped=await inContext(db=>controlState(db,org));
  assert.ok(stopped.paused&&stopped.last_tick);
  await assert.rejects(inContext(db=>controlAutomation(db,org,'owner',{action:'resume',version:'0'}),admin));
  await inContext(db=>controlAutomation(db,org,'owner',{action:'resume',version:stopped.version}),admin);
  const attempts=await inContext(db=>db.query('SELECT event FROM city_crm.automation_events WHERE job_id=$1 ORDER BY id',[job.jobId]));
  assert.deepEqual(attempts.rows.map(r=>r.event),['start','waiting','start','sent']);
  await assert.rejects(inContext(db=>controlAutomation(db,org,'owner',{action:'retry',id:job.jobId,attempts:2}),admin));
  await inContext(async db=>{
    await db.query('SAVEPOINT retry_check');
    await db.query("UPDATE city_crm.financial_email_queue SET sent_at=NULL,provider_id=NULL,finished_as='failed',last_error='provider_http_403' WHERE id=$1",[job.jobId]);
    await controlAutomation(db,org,'admin',{action:'retry',id:job.jobId,attempts:2});
    await assert.rejects(controlAutomation(db,org,'admin',{action:'retry',id:job.jobId,attempts:2}));
    await db.query('ROLLBACK TO SAVEPOINT retry_check');
  },admin);
  console.log('PASS automation pause, stale updates, heartbeat, immutable attempts and single requeue');
  const { encryptMydataCredentials } = await import('../lib/city-settings-crypto.ts');
  const { availableInvoicePayments,recordInvoiceAllocation,unlinkInvoiceAllocation } = await import('../lib/city-invoice-reconciliation.ts');
  const { readInvoiceReceipts } = await import('../lib/city-invoice-receipts.ts');
  await owner.query(`INSERT INTO city_crm.integration_credentials (organization_id,provider,encrypted_payload,updated_by)
    VALUES ($1,'mydata',$2,$3)`,[org,encryptMydataCredentials(org,{username:'test',subscriptionKey:'test',issuerVat:'100000009'}),admin]);
  await owner.query(`INSERT INTO city_crm.client_billing_profiles (organization_id,client_id,timologio_customer_code,vat_country,vat_number,created_by)
    VALUES ($1,$2,'TEST','GR','100000001',$3)`,[org,created,admin]);
  {
   const {scheduleSync,claimSync,finishSync,syncStatus}=await import('../lib/city-mydata-sync.ts');
   const {uniqueBillingClients,isIssuedBy}=await import('../lib/mydata-client-matches.ts');
   const {downloadChanges,refreshArchive,localArchive}=await import('../lib/city-mydata-archive.ts');
   const run=fn=>inContext(fn,admin);
   const one={id:'a',vat_country:'GR',vat_number:'100000001'};
   assert.equal(uniqueBillingClients([one,{...one,id:'b',vat_country:'EL'}]).size,0);
   await run(db=>scheduleSync(db,org,admin,true,0));
   await assert.rejects(run(db=>scheduleSync(db,org,admin,true,0)));
   const claim=()=>run(db=>claimSync(db,org,admin));
   const jobs=(await Promise.all([claim(),claim()])).filter(Boolean);
   assert.equal(jobs.length,1);
   const job=jobs[0];
   const synthetic={mark:'101',issuer_country:'GR',issuer_vat:'100000009',counterpart_country:'GR',counterpart_vat:'100000001',issue_date:job.finish,gross:'25.00',invoice_type:'1.1'};
   const page={invoices:[synthetic,{...synthetic,mark:'111',issuer_vat:'999999999'}],cancellations:[],continuation:null,skipped_invoice_elements:0};
   const snapshot=await downloadChanges(job,async()=>page);
   assert.equal(snapshot.outcome,'complete');
   assert.equal(snapshot.documents.length,2);
   snapshot.documents=snapshot.documents.filter(d=>isIssuedBy(d,'100000009'));
   assert.equal(snapshot.documents.length,1);
   const incomingFailed=await downloadChanges(job,async q=>{
     if(q.source==='received')throw Error('offline');
     return page;
   });
   assert.equal(incomingFailed.source,'received');

   assert.ok(await run(db=>finishSync(db,job,snapshot)));
   const status=()=>run(db=>syncStatus(db,org));
   assert.equal((await status()).snapshot.documents[0].clientId,created);
   assert.equal((await inContext(db=>syncStatus(db,org))).snapshot,null);
   assert.equal(await claim(),null);
   await owner.query("UPDATE city_crm.mydata_schedule SET next_run=now() WHERE organization_id=$1",[org]);
   const again=await claim();
   const partial=await downloadChanges(again,async()=>({...page,skipped_invoice_elements:1}));
   assert.deepEqual(partial,{outcome:'partial',issue:'unreadable',source:'transmitted'});
   const duplicate=await downloadChanges(again,async()=>({...page,skipped_invoice_elements:1,identical_invoice_elements:1}));
   assert.equal(duplicate.outcome,'complete');
   assert.equal(duplicate.documents.length,2);
   duplicate.documents=duplicate.documents.filter(d=>isIssuedBy(d,'100000009'));
   assert.equal(duplicate.documents.length,1);
   const conflict=await downloadChanges(again,async q=>q.source==='received'?{...page,invoices:[{...synthetic,gross:'88.00'}]}:page);
   assert.deepEqual(conflict,{outcome:'partial',issue:'conflict'});
   const cursor={nextPartitionKey:'hidden',nextRowKey:'hidden'};
   const repeat=await downloadChanges(again,async q=>q.source==='received'?{...page,continuation:cursor}:page);
   assert.deepEqual(repeat,{outcome:'partial',source:'received',issue:'cursor_repeat'});
   const {MydataReadError}=await import('../lib/mydata-read-errors.ts');
   const throttled=await downloadChanges(again,async q=>{
     if(q.continuation)throw new MydataReadError('AADE_RATE_LIMITED',429);
     return q.source==='received'?{...page,continuation:cursor}:page;
   });
   assert.deepEqual(throttled,{outcome:'partial',source:'received',issue:'rate_limit'});
   const redacted=await downloadChanges(again,async()=>{throw Error('sensitive raw data')});
   assert.deepEqual(redacted,{outcome:'failed',issue:'read_error',source:'transmitted'});
   await run(db=>finishSync(db,again,partial));
   assert.equal((await status()).snapshot.documents[0].mark,'101');
   assert.equal((await status()).plan.last_issue,'unreadable');
   assert.equal((await status()).plan.issue_source,'transmitted');
   await owner.query("UPDATE city_crm.mydata_schedule SET next_run=now() WHERE organization_id=$1",[org]);
   const success=await claim();
   assert.ok(await run(db=>finishSync(db,success,duplicate)));
   assert.equal((await status()).plan.last_issue,null);
   assert.equal((await status()).plan.issue_source,null);
   console.log('PASS safe sync diagnostics, identical duplicate, conflict, page loop, redaction and recovery');
   await owner.query("UPDATE city_crm.mydata_schedule SET next_run=now() WHERE organization_id=$1",[org]);
   const stale=await claim();
   await run(db=>scheduleSync(db,org,admin,false,1));
   assert.equal(await run(db=>finishSync(db,stale,snapshot)),false);
   const archive=()=>run(db=>localArchive(db,job,{from:'0001-01-01',to:job.finish}));
   const fallback=await archive();
   assert.equal(fallback.complete,false);
   assert.ok(fallback.verified);
   assert.equal(fallback.documents[0].mark,'101');
   const due=()=>owner.query("UPDATE city_crm.mydata_archive SET next_attempt=now() WHERE organization_id=$1",[org]);
   const calls=[];
   const refresh=reader=>refreshArchive(job,async q=>{
     calls.push([q.source,q.mark,!!q.continuation]);
     assert.equal(q.counterpartVat,undefined);
     assert.equal(q.dateFrom,undefined);
     return reader(q);
   },run);
   const empty={...page,invoices:[]};
   const receiptPage={...page,invoices:[{...synthetic,mark:'98765432101234567890',issuer_vat:'999999999'}]};
   const begin=()=>refresh(q=>q.source==='transmitted'?page:receiptPage);
   await refresh(()=>{throw new MydataReadError('AADE_RATE_LIMITED',429)});
   assert.equal((await archive()).issue,'rate_limit');
   assert.deepEqual((await archive()).documents,fallback.documents);
   await begin();
   assert.equal(calls.length,1);
   await due();
   calls.length=0;
   await Promise.all([begin(),begin(),begin()]);
   await begin();
   assert.deepEqual(calls,[['transmitted','0',false],['received','0',false]]);
   const initial=await archive();
   assert.equal(initial.documents.length,3);
   const publications=()=>run(async db=>(await db.query(
     'SELECT id,mark FROM city_crm.income_push_events WHERE organization_id=$1 ORDER BY mark',[org])).rows);
   assert.deepEqual(await publications(),[]);
   assert.ok(initial.complete);
   assert.ok(!initial.due);
   {
     const {invoiceAttention,invoiceContext,storePdf,invoiceFiles}=await import('../lib/city-invoice-files.ts');
     const {customerStatement}=await import('../lib/city-statement-data.ts');
     const {statementPdf}=await import('../lib/city-statement-pdf.ts');
     const {statementXlsx}=await import('../lib/city-statement-xlsx.ts');
     const {unzipSync,strFromU8}=await import('fflate');
     const view=await run(db=>customerStatement(db,org,created));
     const workspace=await run(db=>readFinancialWorkspace(db,org,created,0));
     assert.deepEqual(view.groups.map(g=>g.totals),workspace.totals);
     for(const g of view.groups){
       const sum=k=>g.rows.reduce((total,row)=>total+BigInt(row[k]),0n);
       assert.equal(sum('total'),BigInt(g.totals.agreed_cents));
       assert.equal(sum('credit'),BigInt(g.totals.credit_cents));
       assert.equal(sum('paid'),BigInt(g.totals.paid_cents));
     }
     view.customer.name='=2+2 <δοκιμή>';
     const pdf=await statementPdf(view);
     assert.equal(pdf.subarray(0,5).toString(),'%PDF-');
     const xlsx=unzipSync(statementXlsx(view));
     const sheet=strFromU8(xlsx['xl/worksheets/sheet1.xml']);
     assert.ok(sheet.includes('=2+2 &lt;δοκιμή&gt;')&&!sheet.includes('<f>'));
     assert.ok(sheet.includes('Πληρωμένο')&&xlsx['xl/media/logo.png']);
     const previous=process.env.CITY_MYDATA_READ_ENABLED;
     process.env.CITY_MYDATA_READ_ENABLED='true';
     try{
       const context=mark=>run(db=>invoiceContext(db,org,admin,mark,job.finish));
       assert.equal((await context('101')).client.id,created);
       await assert.rejects(context('111'));
       await assert.rejects(context(receiptPage.invoices[0].mark));
       const name='Τιμολόγιο 101.pdf';
       const save=(n,v=null)=>run(db=>storePdf(db,org,'100000009','101',n,pdf,v));
       await assert.rejects(save('../bad.pdf'));
       const first=await save(name);
       assert.equal(first.filename,name);
       await assert.rejects(save(name));
       const next=await save('updated.pdf',first.version);
       assert.notEqual(next.version,first.version);
       const files=await run(db=>invoiceFiles(db,org,'100000009',initial.documents));
       assert.deepEqual(files,{'101':{filename:'updated.pdf',version:next.version,day:job.finish}});
       await assert.rejects(save(name,first.version));
       assert.equal((await inContext(db=>db.query('SELECT * FROM city_crm.invoice_pdfs'))).rowCount,0);
       assert.equal(await run(db=>invoiceAttention(db,org,admin)),1);
       console.log('PASS exact Backstage totals, PDF, XLSX, invoice issuer, upload versions and file privacy');
     }finally{
       if(previous===undefined)delete process.env.CITY_MYDATA_READ_ENABLED;
       else process.env.CITY_MYDATA_READ_ENABLED=previous;
     }
   }
   const {depositChoices}=await import('../lib/city-deposit-match.ts');
   await run(async db=>{
     await db.query('SAVEPOINT same_amount');
     const choices=()=>depositChoices({db,user:admin,org,clientId:created});
     assert.deepEqual((await choices()).options.map(o=>[o.mark,o.cents]),[['101','2500']]);
     const matched={...form,clientId:created,intent:'finalize',historical:true,amount:'25',invoiceMarks:['101'],
       installments:[{label:'Deposit',basis:'percent',value:'100',receivedOn:'2026-12-01'}]};
     const submit=(payload,key=randomUUID())=>applyFinancialAction(db,org,admin,key,financialAction(payload));
     await assert.rejects(submit({...matched,amount:'26'}),{status:409});
     await assert.rejects(submit({...matched,invoiceMarks:['111']}),{status:409});
     await assert.rejects(submit({...matched,invoiceMarks:['101','101']}),{status:409});
     const key=randomUUID();
     const saved=await submit(matched,key);
     assert.deepEqual(await submit(matched,key),saved);
     const links=await readInvoiceReceipts(db,org,['101']);
     assert.equal(links.length,1);
     assert.equal(links[0].cents,'2500');
     assert.ok(links[0].financial_payment_id);
     assert.equal((await choices()).options.length,0);
     await assert.rejects(submit(matched),{status:409});
     await db.query('ROLLBACK TO SAVEPOINT same_amount');
     const prior=await submit({...form,clientId:created,intent:'finalize',priorDeposit:{amount:'25',receivedOn:'2026-12-01'},invoiceMarks:['101']});
     assert.equal((await readInvoiceReceipts(db,org,['101']))[0].financial_payment_id,prior.depositPaymentId);
     assert.equal((await db.query("SELECT 1 FROM city_crm.office_events WHERE organization_id=$1 AND kind='invoice' AND target=$2",[org,prior.depositPaymentId])).rowCount,0);
     await db.query('ROLLBACK TO SAVEPOINT same_amount');
   });
   assert.equal(calls.length,2);
   console.log('PASS matching historical payments from the local issuer ledger, atomic retry, no duplicate task or AADE request');
   assert.equal((await inContext(db=>db.query('SELECT * FROM city_crm.mydata_records'))).rowCount,0);
   await due();
   const limit=new MydataReadError('AADE_RATE_LIMITED',429);
   limit.retryAfterMs=3600000;
   await refresh(q=>{
     if(q.source==='received')throw limit;
     return {...page,invoices:[{...synthetic,mark:'201'}],continuation:q.continuation?null:cursor};
   });
   const previous=await archive();
   assert.equal(previous.issue,'rate_limit');
   assert.deepEqual(await publications(),[]);
   const {assertReceiptIdentity}=await import('../lib/city-invoice-receipts.ts');
   const checkVersion=()=>run(db=>assertReceiptIdentity(db,org,{clientId:created,mark:'101',country:'GR',vat:'100000001',
     issuer:'100000009',grossCents:'2500',archiveAt:initial.captured.toISOString()}));
   await checkVersion();
   assert.ok(previous.complete);
   assert.ok(previous.next.getTime()>Date.now()+3590000);
   assert.deepEqual(previous.documents,initial.documents);
   await begin();
   assert.deepEqual(calls.slice(2),[['transmitted','111',false],['transmitted','111',true],['received','98765432101234567890',false]]);
   await due();
   await refresh(()=>empty);
   assert.equal(calls.length,6);
   assert.equal(calls.at(-1)[0],'received');
   assert.equal((await archive()).documents.length,4);
   await due();
   await refresh(q=>q.source==='received'?empty:{...empty,cancellations:[{invoice_mark:'101',cancellation_mark:'212'}]});
   const amended=await archive();
   await assert.rejects(checkVersion(),/ενημερώθηκαν/);
   assert.equal(amended.documents.find(d=>d.mark==='101').cancelled_by_mark,'212');
   assert.equal(amended.documents.length,4);
   await due();
   await refresh(q=>q.source==='received'?empty:{...page,invoices:[{...synthetic,gross:'88.00'},{...synthetic,mark:'213'}]});
   assert.equal((await archive()).issue,'conflict');
   assert.deepEqual((await archive()).documents,amended.documents);
   await due();
   await refresh(()=>empty);
   assert.equal(calls.at(-2)[1],'212');
   assert.deepEqual((await archive()).documents,amended.documents);
   await due();
   await refresh(q=>{
     if(q.continuation)throw limit;
     return {...page,invoices:[{...synthetic,mark:'300'}],continuation:cursor};
   });
   assert.equal((await archive()).issue,'rate_limit');
   await due();
   await refresh(q=>q.source==='received'?empty:{...page,invoices:[{...synthetic,mark:'300'},{...synthetic,mark:'301'}]});
   assert.deepEqual(calls.at(-2),['transmitted','212',true]);
   assert.equal((await archive()).documents.length,6);
   await due();
   await refresh(q=>q.source==='transmitted'?{...page,invoices:[{...synthetic,mark:'350',invoice_type:'5.1',related_marks:['201']}]}:empty);
   const historicalView=await run(db=>localArchive(db,job,{from:'0001-01-01',to:'2000-01-01',laterCredits:true}));
   assert.deepEqual(historicalView.documents.map(r=>r.mark),['350']);
   assert.deepEqual((await publications()).map(x=>x.mark),['201','300','301']);
   const incomeKey='income:'+(await publications())[0].id;
   assert.equal(await factsFor(incomeKey),undefined);
   assert.equal((await factsFor(incomeKey,admin)).amountCents,'2500');
   assert.equal((await factsFor(incomeKey,admin)).invoiceMark,'201');
   const {claimSql}=await import('../lib/city-push.ts');
   const device='d'.repeat(64);
   await run(db=>db.query(`INSERT INTO city_crm.push_devices(organization_id,recipient,device,secret,activated_at)
     VALUES($1,$2,$3,'demo',now()-interval '1 hour')`,[org,admin,device]));
   const claimIncome=()=>run(async db=>(await db.query(claimSql,[org,admin,device,true])).rows.map(r=>r.event_key));
   const claimed=[];
   for(let i=0;i<10;i++){
     const keys=await claimIncome();
     claimed.push(...keys);
     if(!keys.length)break;
   }
   assert.equal(claimed.filter(key=>key===incomeKey).length,1);
   await due();
   await refresh(q=>q.source==='transmitted'?{...page,invoices:[{...synthetic,mark:'301'},
     {...synthetic,mark:'400',issuer_vat:'999999999'}],cancellations:[{invoice_mark:'201',cancellation_mark:'405'}]}
     :{...empty,invoices:[{...synthetic,mark:'98765432101234567895'}]});
   assert.deepEqual((await publications()).map(x=>x.mark),['201','300','301']);
   assert.equal(await factsFor(incomeKey,admin),undefined);
   console.log('PASS income notifications ignore baseline, failed sync, resync, credit, wrong issuer and incoming documents');
   console.log('PASS persistent shared archive, concurrent readers, 429 checkpoint, high MARK, atomic conflict and cancellation');
   console.log('PASS scheduled read-only myDATA, duplicate VAT, unique lease, pause, RLS and retention of last complete snapshot');
  }
  const claim={clientId:created,mark:'1000990',country:'GR',vat:'100000001',issuer:'100000009',grossCents:'50000'};
  const {customerStatement}=await import('../lib/city-statement-data.ts');
  const statement=()=>inContext(db=>customerStatement(db,org,created),admin);
  const statementMarks=async()=>(await statement()).groups.flatMap(g=>g.rows.flatMap(row=>row.marks));
  const beforeStatement=await statement();
  const beforeLink=await inContext(db=>availableInvoicePayments(db,org,claim),admin);
  assert.ok(beforeLink.some(payment=>payment.id===partial.paymentId&&payment.available_cents==='50000'));
  const allocationId=randomUUID();
  await inContext(db=>recordInvoiceAllocation(db,org,admin,claim,allocationId,partial.paymentId,50000n),admin);
  await inContext(db=>recordInvoiceAllocation(db,org,admin,claim,allocationId,partial.paymentId,50000n),admin);
  const linked=await inContext(db=>readInvoiceReceipts(db,org,[claim.mark]),admin);
  assert.equal(linked.length,1);
  assert.equal(linked[0].cents,'50000');
  assert.equal(linked[0].financial_payment_id,partial.paymentId);
  const afterStatement=await statement();
  assert.deepEqual(afterStatement.groups.map(g=>g.totals),beforeStatement.groups.map(g=>g.totals));
  assert.deepEqual(await statementMarks(),[claim.mark]);
  const active=await inContext(db=>readFinancialWorkspace(db,org,created,0),admin);
  assert.deepEqual(active.payments.find(p=>p.id===partial.paymentId).invoice_marks,[claim.mark]);
  assert.deepEqual(active.receivables.find(r=>r.id===first.id).invoice_marks,[claim.mark]);
  const {statementXlsx}=await import('../lib/city-statement-xlsx.ts');
  const {unzipSync,strFromU8}=await import('fflate');
  const xml=strFromU8(unzipSync(statementXlsx(afterStatement))['xl/worksheets/sheet1.xml']);
  assert.ok(xml.includes('Παραστατικό')&&xml.includes('>'+claim.mark+'</t>')&&xml.includes('r="G'));
  assert.ok(!xml.includes('undefined'));
  assert.equal((await workspace()).totals[0].collected_cents,'61500');
  if(asOf.today>='2026-12-07'){
    await inContext(async db=>{
      await db.query('SAVEPOINT annual_direct');
      await db.query(`INSERT INTO city_crm.invoice_receipts
        (organization_id,id,client_id,invoice_mark,amount_cents,received_on,created_by)
        VALUES ($1,$2,$3,'999999',550,'2026-12-07',$4)`,[org,randomUUID(),created,admin]);
      const {rows:[receipt]}=await db.query("SELECT id FROM city_crm.invoice_receipts WHERE invoice_mark='999999' AND organization_id=$1",[org]);
      assert.deepEqual(await pushFacts(db,org,'receipt:'+receipt.id),{company:'Synthetic client',amountCents:'550'});
      assert.deepEqual((await customerStatement(db,org,created)).direct,[{day:'2026-12-07',mark:'999999',cents:'550'}]);
      const yearRows=await annualLedger(db,org,2026);
      const customer=yearRows.find(r=>r.client_id===created&&r.currency==='EUR');
      assert.equal(customer.bank,'61500');
      assert.equal(customer.invoices,'550');
      assert.equal((await readReport(db,org,'year',2026,0,false)).months.find(m=>m.month===12).collections,'62050');
      await db.query('ROLLBACK TO SAVEPOINT annual_direct');
    },admin);
  }
  const otherInvoice={...claim,mark:'1000991'};
  await assert.rejects(inContext(db=>recordInvoiceAllocation(db,org,admin,otherInvoice,randomUUID(),partial.paymentId,1n),admin),{status:409});
  await inContext(db=>unlinkInvoiceAllocation(db,org,admin,claim.mark,allocationId,'Synthetic correction'),admin);
  assert.equal((await inContext(db=>readInvoiceReceipts(db,org,[claim.mark]),admin))[0].voided,true);
  assert.deepEqual(await statementMarks(),[]);
  await inContext(db=>recordInvoiceAllocation(db,org,admin,otherInvoice,randomUUID(),partial.paymentId,50000n),admin);
  await act({action:'reverse',paymentId:partial.paymentId,reason:'Synthetic reconciliation reversal',receivedOn:'2026-12-07'});
  assert.equal((await inContext(db=>readInvoiceReceipts(db,org,[otherInvoice.mark]),admin))[0].voided,true);
  assert.deepEqual(await statementMarks(),[]);
  assert.equal(await factsFor('payment:'+partial.paymentId),undefined);
  const {parseWebsiteLead,saveWebsiteLead,verifyWebsiteLeadSignature,websiteLeadPath} = await import('../lib/city-website-leads.ts');
  const leadInput={submissionId:'synthetic_'+randomUUID(),fullName:'Contact Person',service:'SEO',email:'lead@example.test',
    landingPage:'https://example.test/landing?sensitive=removed',utmSource:'test',utmCampaign:'synthetic'};
  const raw=Buffer.from(JSON.stringify(leadInput));
  const leadSecret='e'.repeat(64);
  const stamp=String(Math.floor(Date.now()/1000));
  const signed='v1='+createHmac('sha256',Buffer.from(leadSecret,'hex')).update('POST\n'+websiteLeadPath+'\n'+stamp+'\n').update(raw).digest('hex');
  assert.equal(verifyWebsiteLeadSignature(leadSecret,stamp,signed,raw),true);
  assert.equal(verifyWebsiteLeadSignature(leadSecret,stamp,signed,Buffer.concat([raw,Buffer.from(' ')])),false);
  assert.equal(verifyWebsiteLeadSignature(leadSecret,stamp,signed,raw,Date.now()+360000),false);
  assert.throws(()=>parseWebsiteLead({...leadInput,honeypot:'filled'}),{status:400});
  const lead=parseWebsiteLead(leadInput);
  const sendLead=data=>inContext(db=>saveWebsiteLead(db,org,salesperson,data),salesperson);
  const leads=await Promise.all([sendLead(lead),sendLead(lead)]);
  assert.equal(leads[0].id,leads[1].id);
  assert.equal(leads.filter(result=>result.created).length,1);
  assert.equal(lead.landingPage,'https://example.test/landing');
  await assert.rejects(sendLead({...lead,utmSource:'changed'}),{status:409});
  assert.notEqual((await sendLead({...lead,submissionId:'synthetic_'+randomUUID()})).id,leads[0].id);
  const {convertLead}=await import('../lib/city-lead-conversion.ts');
  const leadVersion=(await owner.query('SELECT version FROM city_crm.leads WHERE id=$1 AND organization_id=$2',[leads[0].id,org])).rows[0].version;
  const {approvedVat}=await import('../lib/city-approved-vat.ts');
  const approval={country:'EL',vat:'123456789',source:'gemi',approvalId:randomUUID()};
  const registryLookup={identity:{country:'EL',vat:approval.vat},source:'gemi',result:{name:'Checked company',status:'found',verification:'official_api'}};
  const convert=(input=approval)=>inContext(async db=>convertLead(db,org,salesperson,leads[0].id,leadVersion,
    await approvedVat(db,org,input)),salesperson);
  await assert.rejects(convert(null),{status:400});
  await assert.rejects(convert(),{status:409});
  await owner.query("INSERT INTO city_crm.client_vat_checks(organization_id,provider,subject_key,request_id,result) VALUES ($1,'gemi',$2,$3,$4)",
    [org,'c'.repeat(64),approval.approvalId,JSON.stringify(registryLookup)]);
  await assert.rejects(convert({...approval,vat:'987654321'}),{status:409});
  const clients=await Promise.all([convert(),convert()]);
  assert.equal(clients[0].id,clients[1].id);
  assert.equal(clients.filter(c=>c.created).length,1);
  assert.equal((await owner.query('SELECT vat_number FROM city_crm.client_billing_profiles WHERE organization_id=$1 AND client_id=$2',[org,clients[0].id])).rows[0].vat_number,approval.vat);
  {
    const {savePushTemplate,readPushTemplates}=await import('../lib/city-push-template-db.ts');
    const {scenarios,standardTemplate,renderPush}=await import('../lib/city-push-templates.ts');
    const save=(value,actor=admin)=>inContext(db=>savePushTemplate(db,org,value),actor);
    const custom={...standardTemplate('bank'),title:'  {εταιρεία} · {ποσό}  '};
    await assert.rejects(save({...custom,title:'{σημειώσεις}'}),{status:400});
    await assert.rejects(save(custom,user),{code:'42501'});
    await assert.rejects(save(custom,salesperson),{code:'42501'});
    const saved=await save(custom);
    assert.equal(saved.version,1);
    assert.equal(saved.title,'{εταιρεία} · {ποσό}');
    await assert.rejects(save(custom),{status:409});
    const updates=await Promise.allSettled([save({...saved,enabled:false}),save({...saved,enabled:false})]);
    assert.equal(updates.filter(r=>r.status==='fulfilled').length,1);
    assert.equal(updates.find(r=>r.status==='rejected').reason.status,409);
    for(const s of scenarios)if(s.key!=='bank')await save(standardTemplate(s.key));
    assert.equal((await inContext(db=>readPushTemplates(db,org),admin)).length,scenarios.length);
    assert.deepEqual((await inContext(db=>readPushTemplates(db,org),salesperson)).map(r=>r.key),['test']);
    assert.equal((await inContext(db=>readPushTemplates(db,randomUUID()),admin)).length,0);
    const workerRead=()=>inContext(async db=>{
      await db.query("SELECT set_config('app.city_push_worker','on',true)");
      return readPushTemplates(db,org,'bank');
    });
    const [muted]=await workerRead();
    const facts=await factsFor(bankKey);
    assert.equal(renderPush('payment',facts,muted),null);
    const active=await save({...muted,enabled:true});
    assert.equal(active.version,3);
    assert.equal(renderPush('payment',facts,(await workerRead())[0]).title,'Synthetic client · 115,00 €');
    assert.equal((await owner.query("SELECT updated_by FROM city_crm.push_templates WHERE organization_id=$1 AND template_key='bank'",[org])).rows[0].updated_by,admin);
    console.log('PASS push template versions, roles, isolated templates, worker selection and mute');
  }
  const {claimSql}=await import('../lib/city-push.ts');
  // Inject the Athens wall clock only into this synthetic SQL fixture.
  const workerDevice='a'.repeat(64);
  await inContext(db=>db.query("INSERT INTO city_crm.push_devices(organization_id,recipient,device,secret,activated_at) VALUES($1,$2,$3,'demo',now()-interval '1 day')",[org,user,workerDevice]));
  const duePush=async time=>(await inContext(db=>db.query(claimSql.replace("now() AT TIME ZONE 'Europe/Athens'",'$5::timestamp'),
    [org,user,workerDevice,true,time]))).rows.map(r=>r.event_key);
  const reminder='invoice:'+tasks.find(t=>t.amount_cents==='11500').target+':';
  const morning=await duePush('2028-07-01 08:59');
  assert.ok(morning.some(k=>k.startsWith('payment:')));
  assert.ok(!morning.some(k=>k.startsWith('invoice:')));
  assert.ok((await duePush('2028-07-01 09:00')).includes(reminder+'2028-07-01'));
  assert.ok(!(await duePush('2028-07-01 11:00')).includes(reminder+'2028-07-01'));
  assert.ok((await duePush('2028-07-02 09:03')).includes(reminder+'2028-07-02'));
  const taskState=state=>inContext(db=>db.query("UPDATE city_crm.office_events SET state=$3 WHERE organization_id=$1 AND kind='invoice' AND target=$2",[org,reminder.split(':')[1],state]));
  assert.deepEqual(await factsFor(reminder+'2028-07-02'),{company:'Synthetic client',amountCents:'11500',currency:'EUR'});
  await taskState('progress');
  assert.equal(await factsFor(reminder+'2028-07-02'),undefined);
  assert.ok(!(await duePush('2028-07-03 09:10')).some(k=>k.startsWith(reminder)));
  await taskState('done');
  assert.ok(!(await duePush('2028-07-04 09:10')).some(k=>k.startsWith(reminder)));
  await taskState('open');
  console.log('PASS payment and daily invoice push, Athens time, duplicate claim and status changes');
  const device='f'.repeat(64);
  const claimPush=(actor=salesperson)=>inContext(db=>db.query(claimSql,[org,actor,device,false]),actor);
  await inContext(db=>db.query("INSERT INTO city_crm.push_devices(organization_id,recipient,device,secret,activated_at) VALUES($1,$2,$3,'synthetic',now()-interval '1 minute')",[org,salesperson,device]),salesperson);
  const {agendaClaimSql}=await import('../lib/city-push.ts');
  const now=new Date().toISOString();
  const upcoming=[{kind:'agenda',ref:'today',due:now},{kind:'event',ref:'meeting:1',due:now}];
  const claimAgenda=()=>inContext(db=>db.query(agendaClaimSql,[org,salesperson,device,false,JSON.stringify(upcoming)]),salesperson);
  const agendaKeys=(await Promise.all([claimAgenda(),claimAgenda()])).flatMap(r=>r.rows.map(job=>job.event_key));
  assert.deepEqual(agendaKeys.sort(),['agenda:today','event:meeting:1']);
  assert.equal((await claimAgenda()).rowCount,0);
  const claimedPush=await Promise.all([claimPush(),claimPush()]);
  assert.equal(claimedPush.flatMap(r=>r.rows).filter(r=>r.event_key.startsWith('lead:')).length,1);
  const keys=claimedPush.flatMap(r=>r.rows.map(row=>row.event_key));
  assert.equal(keys.filter(k=>k==='converted:'+leads[0].id).length,1);
  assert.ok(keys.every(k=>/^(converted|lead):/.test(k)));
  assert.deepEqual(await factsFor('converted:'+leads[0].id,salesperson),{
    company:'Checked company',leadName:'Contact Person',clientId:clients[0].id
  });
  const cb=randomUUID();
  await owner.query(`INSERT INTO city_crm.lead_followups(id,organization_id,lead_id,scheduled_by,company_name,service,contact_on,wake_at,activated_at,callback_at,sync_after)
    VALUES($1,$2,$3,$4,'Example','Επανάκληση',(now() AT TIME ZONE 'Europe/Athens')::date,now(),now(),now() AT TIME ZONE 'Europe/Athens',NULL)`,
    [cb,org,keys.find(k=>k.startsWith('lead:')).split(':')[1],salesperson]);
  assert.equal((await claimPush()).rows[0].event_key,'callback:'+cb);
  assert.ok((await factsFor('callback:'+cb,salesperson)).callbackTime);
  assert.equal(await factsFor('callback:'+cb,user),undefined);
  assert.equal((await claimPush()).rowCount,0);
  await owner.query('UPDATE city_crm.lead_followups SET cancelled_at=now() WHERE id=$1',[cb]);
  assert.equal(await factsFor('callback:'+cb,salesperson),undefined);
  const leadKey=keys.find(k=>k.startsWith('lead:'));
  assert.deepEqual(await factsFor(leadKey,salesperson),{
    leadName:'Contact Person',company:'Contact Person',service:'SEO',followup:false
  });
  assert.equal((await factsFor(leadKey,user)).service,null);
  assert.equal((await claimPush()).rowCount,0);
  assert.equal((await inContext(db=>db.query('SELECT * FROM city_crm.push_devices WHERE recipient=$1',[salesperson]),user)).rowCount,0);
  const threshold=async hours=>(await inContext(db=>db.query(claimSql.replaceAll('now()',"(now()+$5::interval)"),[org,salesperson,device,false,hours+' hours']),salesperson)).rows;
  assert.ok((await threshold(16)).some(r=>r.event_key.startsWith('orange:')));
  assert.ok((await threshold(22)).some(r=>r.event_key.startsWith('red:')));
  assert.equal((await threshold(24)).length,0);
  console.log('PASS lead timer alerts, sales isolation and concurrent delivery claims');
  const count=await inContext(db=>db.query('SELECT count(*)::int AS num FROM city_crm.website_lead_submissions WHERE organization_id=$1',[org]),user);
  assert.equal(count.rows[0].num,0);
  const {dueSubscriptions,generateBillingCycle,listSubscriptions,writeSubscription}=await import('../lib/city-recurring-billing.ts');
  const {advanceBillingDate}=await import('../lib/city-recurring-fields.ts');
  assert.equal(advanceBillingDate('2028-01-31',1,31),'2028-02-29');
  assert.equal(advanceBillingDate('2028-02-29',1,31),'2028-03-31');
  const {rows:[clock]}=await owner.query(`SELECT ((now() AT TIME ZONE 'Europe/Athens')::date)::text AS today,
    ((now() AT TIME ZONE 'Europe/Athens')::date+10)::text AS upcoming,
    ((now() AT TIME ZONE 'Europe/Athens')::date+365)::text AS annual`);
  const monthly={id:randomUUID(),action:'create',clientId:created,kind:'recurring',title:'Synthetic monthly',
    amount:'150',vatRate:'0',vatIncluded:false,currency:'EUR',startsOn:clock.today,nextDueOn:clock.upcoming,months:1};
  const domain={...monthly,id:randomUUID(),kind:'domain',title:'Synthetic domain',provider:'Example Registrar',
    nextDueOn:clock.today,expiresOn:clock.today,months:12,amount:'120'};
  for (const service of [monthly,domain]) await inContext(db=>writeSubscription(db,org,user,service));
  const {renewalSource,renewalOperators}=await import('../lib/city-renewal-sync.ts');
  {
    const {readAgenda,renderAgenda}=await import('../lib/city-agenda.ts');
    const {removeSlot}=await import('../lib/city-agenda-remove.ts');
    // Simulate an existing service. Reminders can be in a different month to the expiry.
    const demo={...domain,id:randomUUID(),kind:'hosting',domain:'hosting.example.test',startsOn:'2026-01-01',
      expiresOn:'2099-01-02',nextDueOn:'2099-01-02',reminders:'30,1,0',notes:'internal-only'};
    const grid=async(db,role,month)=>(await renderAgenda({...await readAgenda(db,org,role,month),connection:undefined})).slots
      .filter(s=>s.kind==='renewal' && s.id.startsWith(demo.id+':'));
    await inContext(async db=>{
      await db.query('SAVEPOINT renewal_test');
      await writeSubscription(db,org,admin,demo);
      assert.ok((await renewalOperators(db,org)).includes(admin));
      const december=await grid(db,'owner','2098-12');
      assert.ok(december.some(s=>s.day==='2098-12-03' && s.title==='Σε 30 μέρες Hosting hosting.example.test'));
      const january=await grid(db,'owner','2099-01');
      assert.equal(january.filter(s=>s.day==='2099-01-02').length,1);
      const entry=january.find(s=>s.day==='2099-01-02');
      assert.equal(entry.title,'Ανανέωση Hosting hosting.example.test');
      assert.equal(entry.clientId,created);
      assert.ok(!JSON.stringify(january).includes('internal-only'));
      assert.deepEqual(await grid(db,'sales','2099-01'),[]);
      await assert.rejects(removeSlot(db,org,{kind:entry.kind,id:entry.id,action:'remove',reason:'invalid'}));
      const source=await renewalSource(db,org,clock.today);
      assert.ok(source.services.some(s=>s.id===demo.id));
      assert.ok(!source.services.some(s=>s.id===monthly.id));
      assert.ok(!JSON.stringify(source).includes('internal-only'));
      await writeSubscription(db,org,admin,{action:'state',id:demo.id,version:1,state:'paused'});
      assert.deepEqual(await grid(db,'owner','2099-01'),[]);
      assert.ok((await renewalSource(db,org,clock.today)).retired.some(s=>s.id===demo.id && s.version===2));
      await db.query('ROLLBACK TO SAVEPOINT renewal_test');
    },admin);
    assert.deepEqual((await inContext(db=>renewalSource(db,org,clock.today),salesperson)).services,[]);
    console.log('PASS renewal calendar projection, payment offsets, lifecycle and roles');
  }
  const due=await inContext(db=>dueSubscriptions(db,org));
  assert.equal(due.length,2);
  const generate=id=>inContext(db=>generateBillingCycle(db,org,user,id));
  const results=await Promise.all([generate(monthly.id),generate(monthly.id)]);
  assert.equal(results.filter(Boolean).length,1);
  assert.equal(await generate(domain.id),true);
  assert.equal(await generate(domain.id),false);
  const {subscriptions:[nextMonthly]}=await inContext(db=>listSubscriptions(db,org,'monthly',0));
  assert.equal((await inContext(db=>listSubscriptions(db,org,'monthly',0,created))).subscriptions[0].id,monthly.id);
  assert.equal((await inContext(db=>listSubscriptions(db,org,'monthly',0,randomUUID()))).subscriptions.length,0);
  assert.equal(nextMonthly.last_due_on,clock.upcoming);
  assert.equal(nextMonthly.next_due_on,advanceBillingDate(clock.upcoming,1,Number(clock.upcoming.slice(-2))));
  const {subscriptions:[renewal]}=await inContext(db=>listSubscriptions(db,org,'renewals',0));
  const renewalDocument=await inContext(db=>getFinancialDocument(db,org,renewal.last_document_id));
  assert.deepEqual(renewalDocument.snapshot.banks.map(bank=>bank.name),['Demo Bank']);
  assert.equal(renewalDocument.snapshot.settings.issuerVat,'123456789');
  assert.equal(proformaForPreview.snapshot.settings.issuerVat,'');
  const plan=await workspace();
  const renewalDue=plan.receivables.find(row=>row.agreement_id===renewal.last_agreement_id);
  const recurringEmails=await owner.query(`SELECT q.schedule_key FROM city_crm.financial_email_queue q
    WHERE q.organization_id=$1 AND document_id=$2 ORDER BY q.scheduled_on`,[org,renewal.last_document_id]);
  assert.deepEqual(recurringEmails.rows.map(row=>row.schedule_key),[
    'initial','reminder-15','reminder-7','reminder-3','reminder-1','reminder-0']);
  const beforeRenewalPayment=await inContext(db=>readFinancialOverview(db,org,30,'day',clock.today));
  await act({action:'collect',currency:'EUR',method:'bank_transfer',receivedOn:clock.today,receivableId:renewalDue.id,amount:'120'});
  const day=await inContext(db=>readFinancialOverview(db,org,30,'day',clock.today));
  assert.equal(day.startsOn,clock.today);
  const bankTotal=o=>BigInt(o.collections.find(c=>c.currency==='EUR')?.bank_month_cents??'0');
  assert.equal(bankTotal(day)-bankTotal(beforeRenewalPayment),12000n);
  assert.equal(day.endsOn,clock.today);
  assert.equal(day.awaitingRenewals,1);
  assert.equal(day.leadsToCall,1); // Converted lead is now Qualified.
  for (const amounts of day.collections) {
    const daily=day.daily.filter(row=>row.currency===amounts.currency&&row.day.startsWith(day.today.slice(0,7)));
    for (const key of ['nexi','bank','manual']) {
      assert.equal(daily.reduce((sum,row)=>sum+BigInt(row[key]),0n), BigInt(amounts[key+'_month_cents']));
    }
    assert.equal(BigInt(amounts.month_cents),BigInt(amounts.nexi_month_cents)+
      BigInt(amounts.bank_month_cents)+BigInt(amounts.manual_month_cents));
  }
  assert.equal(BigInt(day.collections.find(row=>row.currency==='EUR').today_cents)-
    BigInt(beforeRenewalPayment.collections.find(row=>row.currency==='EUR')?.today_cents??'0'),12000n);
  assert.ok(day.upcoming.some(row=>row.kind==='domain_expiry'&&row.id===domain.id&&row.balance_cents===null));
  const renewalUpdate={action:'renew',id:renewal.id,version:renewal.version,expiresOn:clock.annual};
  await inContext(db=>writeSubscription(db,org,user,renewalUpdate));
  const {subscriptions:[renewed]}=await inContext(db=>listSubscriptions(db,org,'renewals',0));
  assert.equal(renewed.expires_on,clock.annual);
  assert.ok(renewed.last_renewed_at);
  await owner.query("UPDATE city_crm.financial_email_queue SET finished_as='suppressed' WHERE organization_id=$1 AND document_id<>$2 AND finished_as IS NULL",
    [org,renewal.last_document_id]);
  await owner.query("UPDATE city_crm.financial_email_queue SET next_attempt_at=now()-interval '1 minute' WHERE organization_id=$1 AND document_id=$2",
    [org,renewal.last_document_id]);
  assert.equal((await inContext(db=>claimFinancialEmail(db,org,mailFrom))).status,'skipped');
  const closed=await owner.query(`SELECT finished_as,last_error FROM city_crm.financial_email_queue
    WHERE organization_id=$1 AND document_id=$2 ORDER BY scheduled_on`,[org,renewal.last_document_id]);
  assert.ok(closed.rows.every(row=>row.finished_as==='suppressed'));
  assert.equal(closed.rows.at(-1).last_error,'request_closed');
  const overview=await inContext(db=>readFinancialOverview(db,org,90));
  assert.equal(overview.today,clock.today);
  assert.ok(overview.upcoming.some(row=>row.title.includes('Synthetic monthly')&&row.balance_cents==='15000'));
  assert.ok(overview.forecast.some(row=>row.currency==='EUR'&&BigInt(row.active_cents)>=15000n));
  assert.equal(overview.awaitingRenewals,0);
  assert.ok(overview.forecast.some(row=>row.currency==='EUR'&&BigInt(row.undated_cents)>0n));
  const annual=await inContext(db=>readFinancialOverview(db,org,365));
  assert.equal(annual.upcoming.filter(row=>row.service_kind==='domain'&&row.balance_cents==='12000').length,1);
  assert.ok(BigInt(annual.forecast.find(row=>row.currency==='EUR').planned_cents)>
    BigInt(overview.forecast.find(row=>row.currency==='EUR').planned_cents));
  const {readClientCommunications}=await import('../lib/city-financial-history.ts');
  const communications=await inContext(db=>readClientCommunications(db,org,created,0));
  assert.ok(communications.deliveries.some(row=>row.document_id===renewal.last_document_id&&row.finished_as==='suppressed'));
  assert.ok(communications.deliveries.every(row=>!Object.hasOwn(row,'envelope')));
  assert.equal((await inContext(db=>readClientCommunications(db,org,created,0),salesperson)).deliveries.length,0);
  assert.equal((await inContext(db=>readClientCommunications(db,org,randomUUID(),0))).deliveries.length,0);
  const {readFinancialMailHealth}=await import('../lib/city-financial-history.ts');
  const health=await inContext(db=>readFinancialMailHealth(db,org));
  assert.equal(health.ready,0);
  assert.ok(health.last_sent_at);
  assert.equal(health.last_test_at,null);
  console.log('PASS recurring cycles, short-month anchor, unique billing, actual renewal and paid reminder suppression');
  console.log('PASS website HMAC, stale signatures, honeypot, secure attribution and duplicate submissions');
  console.log('PASS reconcile a verified invoice, cap allocations, unlink, exclude reversed payments, and avoid double counting');
  console.log('PASS bank confirmation, immutable PDF, nonduplicating email retry, link revocation and renewal');
  const {encryptIntegrationCredentials,decryptIntegrationCredentials}=await import('../lib/city-settings-crypto.ts');
  const {gatewayCredentials,startSandboxCheckout,verifyGatewayCredentials}=await import('../lib/city-gateway.ts');
  const creds=gatewayCredentials({apiKey:'ilg_'+'a'.repeat(48),apiSecret:'b'.repeat(64)});
  const storedGateway=encryptIntegrationCredentials(org,'gateway_staging',creds);
  assert.deepEqual(decryptIntegrationCredentials(org,'gateway_staging',storedGateway),creds);
  assert.throws(()=>decryptIntegrationCredentials(org,'mydata',storedGateway));
  assert.throws(()=>decryptIntegrationCredentials(randomUUID(),'gateway_staging',storedGateway));
  const probeGateway=await inContext(db=>db.query(
    "INSERT INTO city_crm.integration_credentials (organization_id,provider,encrypted_payload,updated_by) VALUES ($1,'gateway_staging',$2,$3)",
    [org,storedGateway,admin]),admin);
  assert.equal(probeGateway.rowCount,1);
  assert.equal((await inContext(db=>db.query("SELECT provider FROM city_crm.integration_credentials WHERE provider='gateway_staging'"),salesperson)).rowCount,0);
  await verifyGatewayCredentials(creds,async (url,options)=>{
    const path=new URL(url).pathname;
    assert.equal(new URL(url).origin,'https://gateway.iluma.gr');
    assert.match(path,/^\/api\/v1\/payments\/by-request-key\/city-connection-test-[a-f0-9]{32}$/);
    assert.equal(options.method,'GET');
    assert.equal(options.body,undefined);
    assert.equal(options.redirect,'error');
    const headers=options.headers;
    const canonical=['GET',path,headers['X-Iluma-Timestamp'],headers['X-Iluma-Nonce'],createHash('sha256').update('').digest('hex')].join('\n');
    assert.equal(headers['X-Iluma-Signature'],createHmac('sha256',creds.apiSecret).update(canonical).digest('hex'));
    return Response.json({error:'Payment not found'},{status:404});
  });
  await assert.rejects(verifyGatewayCredentials(creds,async ()=>Response.json({error:'Not found'},{status:404})),{status:502});
  const sandboxUrl='https://xpaysandbox.nexigroup.com/checkout/test';
  const sandboxReply={environment:'staging',status:'redirect',currency:'EUR',amount_cents:150,checkout_url:sandboxUrl};
  const checkoutKeys=[];
  const testDocument=randomUUID();
  const mockCheckout=async (url,options)=>{
    assert.equal(url,'https://gateway.iluma.gr/api/v1/payments/checkout');
    assert.equal(options.method,'POST');
    assert.equal(options.redirect,'error');
    const headers=options.headers;
    const canonical=['POST',new URL(url).pathname,headers['X-Iluma-Timestamp'],headers['X-Iluma-Nonce'],
      createHash('sha256').update(options.body).digest('hex')].join('\n');
    assert.equal(headers['X-Iluma-Signature'],createHmac('sha256',creds.apiSecret).update(canonical).digest('hex'));
    assert.equal(JSON.parse(options.body).amount_cents,150);
    assert.equal(JSON.parse(options.body).product_sku,'CITY-SANDBOX');
    checkoutKeys.push(headers['Idempotency-Key']);
    return Response.json(sandboxReply,{status:201});
  };
  assert.equal(await startSandboxCheckout(creds,org,testDocument,150,mockCheckout),sandboxUrl);
  assert.equal(await startSandboxCheckout(creds,org,testDocument,150,mockCheckout),sandboxUrl);
  assert.match(checkoutKeys[0],/^city-sandbox-[a-f0-9]{64}$/);
  assert.equal(checkoutKeys[0],checkoutKeys[1]);
  for (const invalid of [{environment:'production'},{amount_cents:151},{checkout_url:'https://example.test/checkout'}]) {
    await assert.rejects(startSandboxCheckout(creds,org,testDocument,150,async ()=>
      Response.json({...sandboxReply,...invalid},{status:201})),{status:502});
  }
  await assert.rejects(startSandboxCheckout(creds,org,testDocument,10001,mockCheckout),{status:422});
  const sandboxWebhook='/api/gateway/city-sandbox/webhook';
  const {POST:receiveSandbox}=await import('../app/api/gateway/city-sandbox/webhook/route.ts');
  process.env.CITY_GATEWAY_SANDBOX_DOCUMENT_ID=testDocument;
  process.env.CITY_GATEWAY_SANDBOX_WEBHOOK_SECRET=creds.apiSecret;
  const event={
    environment:'staging',product_sku:'CITY-SANDBOX',currency:'EUR',amount_cents:150,
    event_id:'e'.repeat(32),external_user_id:'city-sandbox-'+'a'.repeat(32)
  };
  function sandboxEvent(payload=event, options={}) {
    const body=JSON.stringify(payload);
    const timestamp=String(options.timestamp??Math.floor(Date.now()/1000));
    const nonce=randomUUID().replaceAll('-','');
    const digest=createHash('sha256').update(body).digest('hex');
    const signature=createHmac('sha256',creds.apiSecret)
      .update(['POST',sandboxWebhook,timestamp,nonce,digest].join('\n')).digest('hex');
    return new Request('https://city.example.test'+sandboxWebhook,{
      method:'POST',body,headers:{
        'content-type':'application/json','content-length':String(Buffer.byteLength(body)),
        'x-iluma-event-id':event.event_id,'x-iluma-timestamp':timestamp,'x-iluma-nonce':nonce,
        'x-iluma-signature':options.invalid ? '0'.repeat(64) : signature
      }
    });
  }
  assert.equal((await receiveSandbox(sandboxEvent())).status,204);
  assert.equal((await receiveSandbox(sandboxEvent(event,{invalid:true}))).status,401);
  assert.equal((await receiveSandbox(sandboxEvent(event,{timestamp:1600000000}))).status,401);
  assert.equal((await receiveSandbox(sandboxEvent({...event,environment:'production'}))).status,422);
  delete process.env.CITY_GATEWAY_SANDBOX_WEBHOOK_SECRET;
  assert.equal((await receiveSandbox(sandboxEvent())).status,404);
  delete process.env.CITY_GATEWAY_SANDBOX_DOCUMENT_ID;
  console.log('PASS scoped encrypted Gateway settings, read-only probe and signed sandbox checkout');
  const {nexiSandboxOrderId,startNexiSandboxCheckout}=await import('../lib/city-nexi-sandbox.ts');
  const nexiId=nexiSandboxOrderId(org,testDocument,100);
  assert.match(nexiId,/^CT[a-f0-9]{24}$/);
  assert.equal(nexiSandboxOrderId(org,testDocument,100),nexiId);
  assert.notEqual(nexiSandboxOrderId(org,testDocument,150),nexiId);
  const nexiCalls=[];
  let expectNotification=false;
  const mockNexi=async (url,options)=>{
    assert.equal(new URL(url).origin,'https://xpaysandbox.nexigroup.com');
    assert.equal(options.redirect,'error');
    assert.match(options.headers['Correlation-Id'],/^[0-9a-f-]{36}$/);
    nexiCalls.push(options.method);
    if (options.method==='GET') {
      assert.ok(url.endsWith('/orders/'+nexiId));
      return new Response(null,{status:404});
    }
    assert.ok(url.endsWith('/orders/hpp'));
    const body=JSON.parse(options.body);
    assert.deepEqual(body.order,{orderId:nexiId,amount:'100',currency:'EUR'});
    assert.equal(body.paymentSession.amount,'100');
    assert.equal(body.paymentSession.resultUrl,'https://city.iluma.gr/payments/city-sandbox/result');
    assert.equal(body.paymentSession.captureType,'IMPLICIT');
    assert.equal(body.paymentSession.notificationUrl,expectNotification?'https://city.iluma.gr/api/nexi/city-sandbox/notification':undefined);
    return Response.json({hostedPage:sandboxUrl,securityToken:'never-return-this'});
  };
  const sandboxCheckout=await startNexiSandboxCheckout(nexiId,100,mockNexi);
  assert.deepEqual(sandboxCheckout,{url:sandboxUrl,securityToken:'never-return-this'});
  assert.deepEqual(nexiCalls,['GET','POST']);
  expectNotification=true;
  await startNexiSandboxCheckout(nexiId,100,mockNexi,true);
  for (const [status,errorStatus] of [[200,409],[503,502]]) {
    await assert.rejects(startNexiSandboxCheckout(nexiId,100,async (_url,options)=>{
      assert.equal(options.method,'GET');
      return new Response(null,{status});
    }),{status:errorStatus});
  }
  await assert.rejects(startNexiSandboxCheckout(nexiId,100,async (_url,options)=>
    options.method==='GET' ? new Response(null,{status:404}) :
      Response.json({hostedPage:'https://xpay.nexigroup.com/checkout/live'})),{status:502});
  console.log('PASS direct Nexi sandbox checkout, stable reference, and isolated redirect');
  const linkSettings={
    BETTER_AUTH_URL:'https://city.example.test',CITY_FINANCIAL_EMAIL_MODE:'test',
    CITY_FINANCIAL_EMAIL_TEST_RECIPIENT:'internal@example.test',
    CITY_FINANCIAL_EMAIL_FROM:'City <city@example.test>',CITY_RESEND_API_KEY:'synthetic'
  };
  const existingLinkSettings=Object.fromEntries(Object.keys(linkSettings).map(name=>[name,process.env[name]]));
  Object.assign(process.env,linkSettings);
  const resendConfig=testPaymentLinkConfig();
  assert.ok(resendConfig);
  const mailKeys=[];
  const requestId=randomUUID();
  const resendOrder=nexiSandboxOrderId(org,testDocument,100,requestId);
  assert.notEqual(resendOrder,nexiId);
  assert.equal(resendOrder,nexiSandboxOrderId(org,testDocument,100,requestId));
  const testMail=async (_url,options)=>{
    const mail=JSON.parse(options.body);
    assert.deepEqual(mail.to,['internal@example.test']);
    assert.deepEqual(mail.attachments,[]);
    assert.match(mail.subject,/^\[CITY TEST\]/);
    assert.ok(mail.text.includes('https://city.example.test/api/city/financial/documents/'+testDocument+'?preview=card&testAttempt='+requestId));
    mailKeys.push(options.headers['Idempotency-Key']);
    return Response.json({id:'synthetic-test-link'});
  };
  assert.equal((await sendTestPaymentLink(org,testDocument,requestId,resendConfig,testMail)).ok,true);
  assert.equal((await sendTestPaymentLink(org,testDocument,requestId,resendConfig,testMail)).ok,true);
  assert.equal(mailKeys[0],mailKeys[1]);
  const {verifyNexiSandboxCapture}=await import('../lib/city-nexi-sandbox.ts');
  const {prepareNexiSandboxReceipt,deliverNexiSandboxReceipt}=await import('../lib/city-nexi-sandbox-receipt.ts');
  const {readProformaRequest}=await import('../lib/city-payment-links.ts');
  const proforma=await inContext(db=>readProformaRequest(db,org,linkData.document_id),admin);
  assert.ok(proforma);
  const {registerNexiSandboxAttempt,findNexiSandboxAttempt}=await import('../lib/city-nexi-sandbox-notification.ts');
  const callbackActor='nexi-sandbox-fixture-finance';
  await owner.query("INSERT INTO city_crm.members (organization_id,auth_user_id,role) VALUES ($1,$2,'finance')",[org,callbackActor]);
  const providerToken='test-provider-token';
  await inContext(db=>registerNexiSandboxAttempt(db,org,proforma.id,resendOrder,100,providerToken),admin);
  assert.deepEqual(await inContext(db=>findNexiSandboxAttempt(db,org,resendOrder,providerToken),callbackActor),
    {documentId:proforma.id,amountCents:100});
  assert.equal(await inContext(db=>findNexiSandboxAttempt(db,org,resendOrder,'wrong-token'),callbackActor),null);
  assert.equal(await inContext(db=>findNexiSandboxAttempt(db,org,resendOrder,providerToken),salesperson),null);
  const captureTime='2026-12-09T10:09:00.000Z';
  const nexiStatus={
    orderStatus:{
      order:{orderId:resendOrder,amount:'100',currency:'EUR'},
      authorizedAmount:'100',capturedAmount:'100',lastOperationType:'AUTHORIZATION',lastOperationTime:captureTime
    },
    operations:[{
      orderId:resendOrder,operationType:'AUTHORIZATION',operationResult:'EXECUTED',
      operationAmount:'100',operationCurrency:'EUR',operationId:'test-operation-101'
    }]
  };
  const lookupCapture=(orderId,cents)=>verifyNexiSandboxCapture(orderId,cents,async (_url,options)=>{
    assert.equal(options.method,'GET');
    return Response.json(nexiStatus);
  });
  assert.equal(await lookupCapture(resendOrder,101),null);
  const beforeReceipt=(await owner.query("SELECT count(*)::int AS n FROM city_crm.financial_payments WHERE organization_id=$1",[org])).rows[0].n;
  nexiStatus.orderStatus.capturedAmount='0';
  assert.equal(await inContext(db=>prepareNexiSandboxReceipt(db,org,proforma,resendOrder,100,resendConfig,lookupCapture),callbackActor),false);
  assert.equal((await owner.query("SELECT count(*)::int AS n FROM city_crm.nexi_sandbox_receipts WHERE order_id=$1",[resendOrder])).rows[0].n,0);
  nexiStatus.orderStatus.capturedAmount='100';
  assert.equal(await inContext(db=>prepareNexiSandboxReceipt(db,org,proforma,resendOrder,100,resendConfig,lookupCapture),admin),true);
  assert.equal(await inContext(db=>prepareNexiSandboxReceipt(db,org,proforma,resendOrder,100,resendConfig,
    async ()=>assert.fail('The saved test receipt was rebuilt')),admin),true);
  let receiptAttempts=0;
  let receiptPayload;
  const receiptMail=async (_url,options)=>{
    receiptAttempts++;
    assert.equal(options.headers['Idempotency-Key'],'city/'+org+'/nexi-sandbox-receipt-'+resendOrder);
    const mail=JSON.parse(options.body);
    assert.deepEqual(mail.to,['internal@example.test']);
    assert.equal(Buffer.from(mail.attachments[0].content,'base64').subarray(0,5).toString(),'%PDF-');
    if (receiptAttempts===1) {
      receiptPayload=options.body;
      return Response.json({error:'temporary test failure'},{status:503});
    }
    assert.equal(options.body,receiptPayload);
    return Response.json({id:'synthetic-nexi-receipt'});
  };
  await assert.rejects(inContext(db=>deliverNexiSandboxReceipt(db,org,resendOrder,resendConfig,receiptMail),callbackActor),{status:502});
  assert.equal((await inContext(db=>deliverNexiSandboxReceipt(db,org,resendOrder,resendConfig,receiptMail),callbackActor)).alreadySent,false);
  assert.equal((await inContext(db=>deliverNexiSandboxReceipt(db,org,resendOrder,resendConfig,receiptMail),callbackActor)).alreadySent,true);
  assert.equal(receiptAttempts,2);
  assert.equal((await owner.query("SELECT count(*)::int AS n FROM city_crm.financial_payments WHERE organization_id=$1",[org])).rows[0].n,beforeReceipt);
  console.log('PASS verified Nexi Sandbox capture and one durable test receipt outside accounting');
  process.env.CITY_FINANCIAL_EMAIL_MODE='live';
  assert.equal(testPaymentLinkConfig(),null);
  for (const [name,value] of Object.entries(existingLinkSettings)) {
    if (value===undefined) delete process.env[name];
    else process.env[name]=value;
  }
  console.log('PASS private test payment email recipient and idempotency');

  const {lookupNexiOrder,openNexiCheckout,confirmedNexiCapture,nexiCheckoutConfig,nexiCheckoutIncludes,nexiLiveConfig} =
    await import('../lib/city-nexi-live.ts');
  const {settleNexiPayment} = await import('../lib/city-nexi-live-payments.ts');
  const liveOrder='CL'+'a'.repeat(24);
  const liveToken='synthetic-provider-token';
  const liveConfig={...config,apiKey:'synthetic-fixture-key',checkoutHost:'xpay.nexigroup.com'};
  const liveUrl='https://xpay.nexigroup.com/checkout/fixture';
  let liveCheckoutRequests=0;
  const liveCheckout=await openNexiCheckout(liveConfig,liveOrder,'100',async(url,options)=>{
    assert.equal(new URL(url).hostname,'xpay.nexigroup.com');
    liveCheckoutRequests++;
    if (options.method==='GET') return new Response(null,{status:404});
    const body=JSON.parse(options.body);
    assert.deepEqual(body.order,{orderId:liveOrder,amount:'100',currency:'EUR'});
    assert.equal(body.paymentSession.captureType,'IMPLICIT');
    assert.equal(body.paymentSession.notificationUrl,config.origin.origin+'/api/nexi/notification');
    return Response.json({hostedPage:liveUrl,securityToken:liveToken});
  });
  assert.equal(liveCheckoutRequests,2);
  assert.equal(liveCheckout.url,liveUrl);
  await assert.rejects(openNexiCheckout(liveConfig,liveOrder,'100',async(_url,options)=>
    options.method==='GET' ? new Response(null,{status:404}) :
      Response.json({hostedPage:'https://xpaysandbox.nexigroup.com/checkout/fixture',securityToken:liveToken})),{status:502});
  const liveStatus={
    orderStatus:{
      order:{orderId:liveOrder,amount:'100',currency:'EUR'},lastOperationType:'CAPTURE',capturedAmount:'100'
    },
    operations:[{
      orderId:liveOrder,operationType:'CAPTURE',operationResult:'EXECUTED',operationCurrency:'EUR',
      operationAmount:'100',operationId:'fixture-live-operation',operationTime:'2026-12-09T22:30:00Z'
    }]
  };
  assert.equal(confirmedNexiCapture(liveStatus,liveOrder,'101'),null);
  assert.equal(confirmedNexiCapture({...liveStatus,orderStatus:{...liveStatus.orderStatus,lastOperationType:'REFUND'}},liveOrder,'100'),null);
  const insertLive=(db)=>db.query(`
    INSERT INTO city_crm.nexi_live_attempts
      (organization_id,order_id,request_id,checkout_nonce,amount_cents,checkout_url,token_hash)
    VALUES ($1,$2,$3,$4,100,$5,$6)
  `,[org,liveOrder,request.requestId,'b'.repeat(32),liveUrl,createHash('sha256').update(liveToken).digest()]);
  await assert.rejects(inContext(insertLive,salesperson),{code:'42501'});
  await inContext(insertLive);
  assert.deepEqual(await inContext(db=>lockPaymentChoice(db,org,request.requestId)),{bank:false,card:true});
  assert.equal(await inContext(db=>settleNexiPayment(db,org,user,liveOrder,
    ()=>assert.fail('Unverified callback attempted a provider lookup'),{token:'invalid-token'})),'unknown');
  const lookup=(capturedAmount)=>lookupNexiOrder(liveConfig,liveOrder,async()=>
    Response.json({...liveStatus,orderStatus:{...liveStatus.orderStatus,capturedAmount}}));
  assert.equal(await inContext(db=>settleNexiPayment(db,org,user,liveOrder,()=>lookup('0'))),'pending');
  assert.deepEqual(await Promise.all([
    inContext(db=>settleNexiPayment(db,org,user,liveOrder,()=>lookup('100'),{token:liveToken})),
    inContext(db=>settleNexiPayment(db,org,user,liveOrder,()=>lookup('100')))
  ]),['received','received']);
  const booked=await inContext(db=>db.query(`
    SELECT p.amount_cents::text,p.received_on::text,q.recipient
    FROM city_crm.financial_payments p
    JOIN city_crm.financial_documents d ON d.organization_id=p.organization_id AND d.payment_id=p.id
    JOIN city_crm.financial_email_queue q ON q.organization_id=d.organization_id AND q.document_id=d.id
    WHERE p.organization_id=$1 AND p.reference=$2
  `,[org,'Nexi '+liveOrder+' / fixture-live-operation']));
  assert.equal(await invoiceCount('Nexi'),1);
  const {rows:[livePayment]}=await inContext(db=>db.query(
    'SELECT id FROM city_crm.financial_payments WHERE organization_id=$1 AND reference=$2',
    [org,'Nexi '+liveOrder+' / fixture-live-operation']));
  const liveDetails=await factsFor('payment:'+livePayment.id);
  assert.equal(liveDetails.nexi,true);
  assert.equal(liveDetails.amountCents,'100');
  assert.ok(liveDetails.project);
  await assert.rejects(inContext(db=>removeRecord(db,org,{
    id:livePayment.id,kind:'payment',paidCents:'100',confirmReversal:true,reason:'test'
  })),/Nexi/);
  await assert.rejects(act({action:'reverse',paymentId:livePayment.id,reason:'test',receivedOn:asOf.today}),/Nexi/);
  assert.equal((await factsFor('payment:'+livePayment.id)).amountCents,'100');
  if(asOf.today>='2026-12-10'){
    const ledger=await inContext(db=>annualLedger(db,org,2026));
    const clientYear=ledger.find(r=>r.client_id===created&&r.currency==='EUR');
    assert.equal(clientYear.nexi,'100');
    assert.equal(clientYear.movements.find(m=>m.id===livePayment.id).kind,'nexi');
  }
  assert.deepEqual(booked.rows,[{amount_cents:'100',received_on:'2026-12-10',recipient:'demo@example.test'}]);
  console.log('PASS Nexi Live checkout validation, verified capture, concurrent reconciliation and receipt queue');

  const checkoutVars={
    CITY_CRM_ENABLED:'true',
    CITY_FINANCIAL_AUTOMATION_ORG:org,
    CITY_FINANCIAL_AUTOMATION_ACTOR:user,
    CITY_PAYMENT_LINK_KEY:'c'.repeat(64),
    CITY_PAYMENT_PORTAL_ORIGIN:'https://city.iluma.gr',
    CITY_NEXI_LIVE_API_KEY:'synthetic-fixture-key',
    CITY_NEXI_LIVE_CHECKOUT_HOST:'xpay.nexigroup.com',
    CITY_NEXI_LIVE_CHECKOUT_ENABLED:'true',
    CITY_NEXI_LIVE_CHECKOUT_DOCUMENT_ID:proforma.id
  };
  const priorCheckoutVars=Object.fromEntries(Object.keys(checkoutVars).map(key=>[key,process.env[key]]));
  try {
    Object.assign(process.env,checkoutVars);
    const scoped=nexiCheckoutConfig();
    assert.ok(scoped);
    assert.equal(nexiCheckoutIncludes(scoped,proforma.id),true);
    assert.equal(nexiCheckoutIncludes(scoped,randomUUID()),false);
    process.env.CITY_NEXI_LIVE_CHECKOUT_DOCUMENT_ID='';
    assert.equal(nexiCheckoutConfig(),null);
    assert.ok(nexiLiveConfig());
    delete process.env.CITY_NEXI_LIVE_CHECKOUT_DOCUMENT_ID;
    assert.equal(nexiCheckoutIncludes(nexiCheckoutConfig(),randomUUID()),true);
    process.env.CITY_NEXI_LIVE_CHECKOUT_ENABLED='false';
    assert.equal(nexiCheckoutConfig(),null);
    assert.ok(nexiLiveConfig());
  } finally {
    for (const [key,value] of Object.entries(priorCheckoutVars)) {
      if (value===undefined) delete process.env[key];
      else process.env[key]=value;
    }
  }
  console.log('PASS Nexi checkout document scope and independent notification configuration');

  const {readClientDocuments}=await import('../lib/city-financial-history.ts');
  for (let i=0;i<20;i++) await act({action:'collect',currency:'EUR',method:'cash',receivedOn:clock.today,amount:'1'});
  const firstDocuments=await inContext(db=>readClientDocuments(db,org,created,0));
  const nextDocuments=await inContext(db=>readClientDocuments(db,org,created,20));
  assert.equal(firstDocuments.documents.length,20);
  assert.equal(firstDocuments.more,true);
  assert.ok(nextDocuments.documents.length);
  assert.ok(nextDocuments.documents.every(row=>!firstDocuments.documents.some(first=>first.id===row.id)));
  assert.equal((await inContext(db=>readClientDocuments(db,org,created,0),salesperson)).documents.length,0);
  console.log('PASS finance calendar, client history pagination, contact delivery status and role isolation');

  // Annual hosting must stay unrenewed after collection until a human confirms it.
  const hosting={...domain,id:randomUUID(),kind:'hosting',title:'Annual website hosting',amount:'193,55',vatRate:'24'};
  await inContext(db=>writeSubscription(db,org,user,hosting));
  assert.equal(await generate(hosting.id),true);
  assert.equal(await generate(hosting.id),false);
  const serviceById=async(mode,id)=>(await inContext(db=>listSubscriptions(db,org,mode,0,created))).subscriptions.find(s=>s.id===id);
  const hosted=await serviceById('renewals',hosting.id);
  assert.deepEqual([hosted.vat_cents,hosted.total_cents],['4645','24000']);
  const hostingInvoice=await owner.query(`SELECT net_cents,vat_cents,total_cents FROM city_crm.financial_agreements
    WHERE organization_id=$1 AND id=$2`,[org,hosted.last_agreement_id]);
  assert.deepEqual(hostingInvoice.rows[0],{net_cents:'19355',vat_cents:'4645',total_cents:'24000'});
  const extend=()=>inContext(db=>writeSubscription(db,org,user,{...renewalUpdate,id:hosting.id,version:hosted.version}));
  await assert.rejects(extend(),{status:409});
  const collectCycle=async(service,amount)=>{
    const row=(await owner.query('SELECT id FROM city_crm.financial_receivables WHERE organization_id=$1 AND agreement_id=$2 AND ordinal=1',
      [org,service.last_agreement_id])).rows[0];
    return act({...collect,receivedOn:clock.today,receivableId:row.id,amount});
  };
  await collectCycle(hosted,'240');
  const settledHosting=await serviceById('renewals',hosting.id);
  assert.equal(settledHosting.last_paid_cents,'24000');
  assert.equal(settledHosting.last_renewed_at,null);
  await extend();
  assert.equal((await serviceById('renewals',hosting.id)).expires_on,clock.annual);
  await assert.rejects(extend(),{status:409});

  const monthlyQueue=(await owner.query(`SELECT schedule_key FROM city_crm.financial_email_queue
      WHERE organization_id=$1 AND document_id=$2 ORDER BY scheduled_on`,[org,nextMonthly.last_document_id])).rows;
  assert.deepEqual(monthlyQueue.map(row=>row.schedule_key),['initial','reminder-5','reminder-3','reminder-0']);
  await collectCycle(nextMonthly,'150');
  assert.equal((await serviceById('monthly',monthly.id)).last_paid_cents,'15000');
  // Use a long initial lead time to exercise the next period without advancing the DB clock.
  const rolling={...monthly,id:randomUUID(),nextDueOn:clock.today,reminders:'40,5,0',expiresOn:advanceBillingDate(clock.today,1,Number(clock.today.slice(-2)))};
  await inContext(db=>writeSubscription(db,org,user,rolling));
  assert.equal(await generate(rolling.id),true);
  const monthOne=await serviceById('monthly',rolling.id);
  await collectCycle(monthOne,'150');
  assert.equal(await generate(rolling.id),true);
  const monthTwo=await serviceById('monthly',rolling.id);
  assert.notEqual(monthOne.last_document_id,monthTwo.last_document_id);
  assert.equal(monthTwo.last_paid_cents,'0');
  assert.equal(monthTwo.last_due_on,rolling.expiresOn);
  assert.equal(await generate(rolling.id),false);
  assert.ok(!(await inContext(db=>dueSubscriptions(db,org))).some(row=>row.id===rolling.id));
  const {readMailActivity}=await import('../lib/city-financial-history.ts');
  const recent=await inContext(db=>readMailActivity(db,org,0,false));
  assert.ok(recent.items.length>0&&recent.items.length<=20);
  assert.ok(recent.items.every(row=>!('envelope' in row||'recipient' in row||'last_error' in row)));
  assert.equal((await inContext(db=>readMailActivity(db,org,0,false),salesperson)).items.length,0);
  assert.ok((await inContext(db=>readMailActivity(db,org,0,true))).items.every(row=>row.state==='failed'));
  console.log('PASS hosting renewal gate, independent paid monthly cycles, expiration and private delivery log');

  // Synthetic server lookups only. Never create an order at the provider.
  const prepareCapture=async(requestId,amount)=>{
    const nonce=randomUUID().replaceAll('-','');
    const orderId='CL'+nonce.slice(0,24);
    const token='test-'+nonce;
    await inContext(db=>db.query(`
      INSERT INTO city_crm.nexi_live_attempts
       (organization_id,order_id,request_id,checkout_nonce,amount_cents,checkout_url,token_hash)
      VALUES ($1,$2,$3,$4,$5,$6,$7)
    `,[org,orderId,requestId,nonce,amount,liveUrl,createHash('sha256').update(token).digest()]));
    return (cancel=false)=>inContext(db=>settleNexiPayment(db,org,user,orderId,async()=>({
      orderStatus:{order:{orderId,amount,currency:'EUR'},lastOperationType:cancel?'CANCEL':'CAPTURE',
        authorizedAmount:cancel?'0':amount,capturedAmount:cancel?'0':amount},
      operations:[{...liveStatus.operations[0],orderId,operationAmount:amount,
        operationId:'op-'+nonce,operationResult:cancel?'CANCELED':'EXECUTED'}]
    }),{token}));
  };
  const captureSummary=async requestId=>(await owner.query(`
    SELECT count(*)::int AS receipts, count(q.id)::int AS emails,
      COALESCE(sum(p.amount_cents),0)::text AS gross,
      COALESCE(sum(a.amount_cents),0)::text AS allocated
    FROM city_crm.nexi_live_attempts n
    JOIN city_crm.financial_payments p ON p.organization_id=n.organization_id
      AND p.reference='Nexi '||n.order_id||' / '||n.operation_id
    JOIN city_crm.financial_documents d ON d.organization_id=p.organization_id AND d.payment_id=p.id
    LEFT JOIN city_crm.financial_email_queue q ON q.organization_id=d.organization_id AND q.document_id=d.id
    LEFT JOIN city_crm.financial_allocations a ON a.organization_id=p.organization_id AND a.payment_id=p.id
    WHERE n.organization_id=$1 AND n.request_id=$2
  `,[org,requestId])).rows[0];
  const single=await act({...form,title:'Single payment',intent:'finalize',installments:[]});
  const full=await prepareCapture(single.requestId,'300000');
  assert.equal(await full(),'received');
  assert.deepEqual(await captureSummary(single.requestId),{receipts:1,emails:1,gross:'300000',allocated:'300000'});
  const concurrent=await act({...form,title:'Late capture',intent:'finalize',amount:'1200',installments:[]});
  const late=await prepareCapture(concurrent.requestId,'50000');
  assert.equal(await late(true),'canceled');
  assert.equal((await captureSummary(concurrent.requestId)).receipts,0);
  const retry=await prepareCapture(concurrent.requestId,'100000');
  // A previously closed order can still receive a verified late callback.
  assert.deepEqual(await Promise.all([late(),retry()]),['received','received']);
  assert.deepEqual(await captureSummary(concurrent.requestId),{receipts:2,emails:2,gross:'150000',allocated:'120000'});
  assert.equal(await late(),'received');
  assert.equal((await captureSummary(concurrent.requestId)).receipts,2);
  console.log('PASS simulated full payment, canceled attempt, two distinct captures, capped allocation and duplicate notification');

  const {collectionHold}=await import('../lib/city-financial-holds.ts');
  const currentReport=await inContext(db=>readReport(db,org,'remaining',2026,0,false));
  const specimen=currentReport.balances.find(b=>b.currency==='EUR'&&b.client_id===created);
  assert.ok(specimen);
  const hold={kind:'hold',id:specimen.id,version:specimen.version,balance:specimen.remaining,reason:'Synthetic collection hold'};
  const changeHold=raw=>inContext(db=>collectionHold(db,org,user,raw));
  const totalBefore=(await workspace()).totals.find(t=>t.currency==='EUR');
  await changeHold(hold);
  await assert.rejects(changeHold(hold));
  const heldRow=(await inContext(db=>readReport(db,org,'remaining',2026,0,false,true))).balances[0];
  assert.equal(heldRow.id,specimen.id);
  const currentTotal=(await workspace()).totals.find(t=>t.currency==='EUR');
  assert.equal(currentTotal.collected_cents,totalBefore.collected_cents);
  assert.equal(BigInt(currentTotal.open_cents),BigInt(totalBefore.open_cents)-BigInt(hold.balance));
  await changeHold({kind:'restore',id:hold.id,hold:heldRow.hold});
  await assert.rejects(changeHold(hold));
  assert.equal((await workspace()).totals.find(t=>t.currency==='EUR').open_cents,totalBefore.open_cents);
  const restoreId=randomUUID();
  await inContext(db=>writeSubscription(db,org,user,{...domain,id:restoreId}));
  await inContext(db=>writeSubscription(db,org,user,{id:restoreId,version:1,action:'state',state:'cancelled'}));
  const lost=await inContext(db=>listSubscriptions(db,org,'renewals',0,null,'lost'));
  assert.ok(lost.subscriptions.some(s=>s.id===restoreId));
  await inContext(db=>writeSubscription(db,org,user,{id:restoreId,version:2,action:'restore'}));
  assert.equal((await serviceById('renewals',restoreId)).state,'paused');
  assert.ok((await inContext(db=>costReport(db,org,Number(clock.today.slice(0,4))))).services.some(s=>s.service_id===domain.id));
  console.log('PASS reversible collection holds, unchanged receipts, renewal filters and paused recovery');
  const {listProposals,addProposal,respondProposal,proposalId}=await import('../lib/city-proposals.ts');
  const spec={client_id:created,key:randomUUID(),title:'Website',description:'Example',items:[{label:'Build',amount:'100.10'}],vat:'24.02',expires_on:'2099-12-31'};
  const initialProposal=await inContext(db=>addProposal(db,org,spec));
  const revised=await inContext(db=>addProposal(db,org,{...spec,previous:initialProposal.id}));
  await assert.rejects(inContext(db=>respondProposal(db,org,user,initialProposal.id,'accepted','Alice')));
  const offers=await inContext(db=>listProposals(db,org));
  assert.equal(offers[0].amount_cents,'12412');
  const proof=offers[0].link.split('/').pop();
  assert.equal(proposalId(proof,config),revised.id);
  assert.equal(verifyPaymentLink(proof,config),null);
  assert.equal(proposalId(token,config),null);
  assert.equal(await factsFor('offer:'+revised.id),undefined);
  const accept=()=>inContext(db=>respondProposal(db,org,user,revised.id,'accepted','Alice'));
  const answered=await Promise.allSettled([accept(),accept()]);
  assert.equal(answered.filter(x=>x.status==='fulfilled').length,1,JSON.stringify(answered));
  const offerKeys=async (actor,dev)=>(await inContext(db=>db.query(claimSql.replace('LIMIT 8','LIMIT 1000'),
    [org,actor,dev,actor===user]),actor)).rows.filter(r=>r.event_key.startsWith('offer:')).map(r=>r.event_key);
  assert.deepEqual(await offerKeys(salesperson,device),[]);
  assert.deepEqual(await offerKeys(user,workerDevice),['offer:'+revised.id]);
  assert.deepEqual(await offerKeys(user,workerDevice),[]);
  assert.deepEqual(await factsFor('offer:'+revised.id),{
    offerId:revised.id,offerTitle:'Website',company:'Synthetic client'
  });
  assert.equal((await inContext(db=>listWork(db,org,user,'finance','board',false))).items.length,1);
  assert.equal((await inContext(db=>db.query("SELECT id FROM city_crm.financial_agreements WHERE title='Website' AND finalized_at IS NOT NULL AND starts_on=agreed_on AND total_cents=12412"))).rowCount,1);
  {
  const meeting={...item,id:randomUUID(),kind:'calendar',stage:'Κερδήθηκε'};
  await work(meeting);
  const transfer=version=>inContext(db=>meetingCard(db,org,{id:meeting.id,version}),salesperson);
  await assert.rejects(transfer(2));
  const [firstCard,secondCard]=await Promise.all([transfer(1),transfer(1)]);
  assert.equal(firstCard.id,secondCard.id);
  const cal=(await inContext(db=>listWork(db,org,salesperson,'sales','calendar',false),salesperson));
  const linked=cal.items.find(row=>row.id===meeting.id);
  assert.equal(linked.card_stage,'Κλεισμένο');
  assert.equal(linked.card_id,firstCard.id);
  console.log('PASS one Board card for concurrent meeting transfers');
  }
  console.log('PASS proposal revisions, distinct signatures, single acceptance, final agreement and board card');
  const {signedReference,backstageSummary}=await import('../lib/city-backstage.ts');
  const {readBackstageSummary,submitWebsiteLead}=await import('../integrations/city-server.mjs');
  process.env.CITY_BACKSTAGE_SECRET='b'.repeat(64);
  process.env.CITY_WEBSITE_LEAD_SECRET=leadSecret;
  await readBackstageSummary({backstage_reference:'example'},async(url,r)=>{
    const stamp=r.headers['x-city-timestamp'],sig=r.headers['x-city-signature'];
    assert.equal(signedReference(r.body,stamp,sig,process.env.CITY_BACKSTAGE_SECRET),'example');
    assert.equal(signedReference(r.body+' ',stamp,sig,process.env.CITY_BACKSTAGE_SECRET),null);
    assert.equal(signedReference(r.body,stamp,sig,process.env.CITY_BACKSTAGE_SECRET,Date.now()+100000),null);
    return Response.json({totals:[]});
  });
  await submitWebsiteLead({submissionId:'synthetic-01',fullName:'Example',phone:'123'},async(url,r)=>{
   assert.ok(verifyWebsiteLeadSignature(leadSecret,r.headers['x-city-timestamp'],r.headers['x-city-signature'],Buffer.from(r.body)));
   return Response.json({created:true});
  });
  assert.equal(await inContext(db=>backstageSummary(db,org,'example')),null);
  await owner.query("UPDATE city_crm.clients SET backstage_reference='example' WHERE organization_id=$1 AND id=$2",[org,created]);
  const summary=await inContext(db=>backstageSummary(db,org,'example'));
  assert.ok(summary.totals.length>0);
  assert.deepEqual(Object.keys(summary.totals[0]).sort(),['credit_cents','currency','future_cents','open_cents']);
  const binding='bs:'+'a'.repeat(24)+':'+created;
  for(const reference of ['bs:invalid', 'bs:'+'a'.repeat(24)+':'+randomUUID(), binding]){
    await owner.query('UPDATE city_crm.clients SET backstage_reference=$3 WHERE organization_id=$1 AND id=$2',[org,created,reference]);
    const result=await inContext(db=>backstageSummary(db,org,reference));
    assert.deepEqual(result,reference===binding?summary:null);
  }
  console.log('PASS signed website and Backstage adapters, client binding, expiry, tamper rejection and limited summary');
  {
  const {insertLeadBatch}=await import('../lib/city-lead-batch.ts');
  const batch=leadRows('company_name;city;phone;source\n'+Array.from({length:100},(_,i)=>'Example'+i+';Athens;210 555 '+i+';CSV').join('\n'));
  const loadBatch=rows=>inContext(db=>insertLeadBatch(db,org,salesperson,rows),salesperson);
  assert.deepEqual(await loadBatch(batch),{added:100,skipped:0});
  assert.deepEqual(await loadBatch(batch.map(row=>({...row,phone:row.phone.replaceAll(' ','')}))),{added:0,skipped:100});
  const other={...item,id:randomUUID(),title:'Another task'};
  await work(other);
  const reorder=order=>inContext(db=>orderWork(db,org,{kind:item.kind,stage:item.stage,order}),salesperson);
  const order=[{id:item.id,version:4},{id:other.id,version:1}];
  await assert.rejects(reorder([order[0],order[0]]));
  const results=await Promise.allSettled([reorder(order),reorder([...order].reverse())]);
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  const expected=results[0].status==='fulfilled'?order:[...order].reverse();
  assert.deepEqual((await todo()).items.map(x=>x.id),expected.map(x=>x.id));
  await assert.rejects(reorder(order));
  const {workPeriod}=await import('../lib/city-work-fields.ts');
  assert.deepEqual(workPeriod('2027-01-01','week'),['2026-12-28','2027-01-03']);
  assert.deepEqual(workPeriod('2028-02-20','month'),['2028-02-01','2028-02-29']);
  {
    const {quickLog,logContact,undoContact}=await import('../lib/city-quick-log.ts');
    const leadId=(await inContext(db=>db.query("SELECT id FROM city_crm.leads WHERE organization_id=$1 AND company_name='Example1'",[org]))).rows[0].id;
    const retryKey=randomUUID(),due_at='2027-01-03T10:15';
    const record=(key,previous,due)=>inContext(db=>logContact(db,org,salesperson,key,leadId,'Booked','Example',{sync:true,previous,due_at:due}),salesperson);
    const logs=filters=>inContext(db=>quickLog(db,org,salesperson,new URLSearchParams(filters)),salesperson);
    const [a,b]=await Promise.all([record(retryKey,'to_call',due_at),record(retryKey,'to_call',due_at)]);
    assert.equal(a.entry.id,b.entry.id);
    assert.notEqual(a.created,b.created);
    await assert.rejects(record(retryKey,'to_call','2027-01-04T10:15'),{status:409});
    await assert.rejects(record(randomUUID(),'to_call',due_at),{status:409});
    const {today}=await logs({});
    const page=await logs({mine:'1',day:today,source:'CSV'});
    assert.deepEqual([page.calls,page.booked,page.total],[1,1,2]);
    assert.equal(page.activities.find(r=>r.kind==='call').due_at,due_at);
    assert.equal(page.leads.find(l=>l.id===leadId).status,'booked');
    assert.equal((await logs({source:'CSV',day:'2001-01-01'})).total,0);
    assert.equal((await logs({source:'CSV',offset:'100'})).activities.length,0);
    const undo=id=>inContext(db=>undoContact(db,org,salesperson,id),salesperson);
    await assert.rejects(inContext(db=>undoContact(db,org,user,a.entry.id)));
    await undo(a.entry.id);
    await assert.rejects(undo(a.entry.id),{status:409});
    const after=await logs({mine:'1',source:'CSV'});
    assert.equal(after.calls,0);
    assert.equal(after.leads.find(l=>l.id===leadId).status,'to_call');
    const scheduled=await record(randomUUID(),'to_call',due_at);
    const appointments=await inContext(db=>listWork(db,org,salesperson,'sales','calendar',false),salesperson);
    assert.ok(!appointments.items.some(x=>x.id===a.entry.id));
    await work({...appointments.items.find(x=>x.id===scheduled.entry.id),title:'Changed meeting'});
    await assert.rejects(undo(scheduled.entry.id),{status:409});
    await owner.query("INSERT INTO city_crm.activities(organization_id,lead_id,actor_user_id,kind,outcome,idempotency_key) SELECT $1,$2,$3,'call','No Answer',gen_random_uuid()::text FROM generate_series(1,101)",[org,leadId,salesperson]);
    const second=await logs({source:'CSV',offset:'100'});
    assert.equal(second.missed,101);
    assert.equal(second.calls,102);
    assert.equal(second.activities.length,second.total-100);
    const {leadPage}=await import('../lib/city-lead-page.ts');
    const pageOfLeads=await inContext(db=>leadPage(db,org,'','',100),salesperson);
    assert.ok(pageOfLeads.total>100);
    assert.equal(pageOfLeads.total,pageOfLeads.leads.length+100);
    const single=await inContext(db=>leadPage(db,org,'Example1','booked',0),salesperson);
    assert.equal(single.total,1);
    assert.equal(single.booked,1);
    assert.ok(single.leads[0].last_contact);
    assert.equal((await logs({lead:leadId})).leads[0].id,leadId);
    console.log('PASS Quick Log filtered totals, atomic status update, stale state rollback and single meeting on retries');
  }
  console.log('PASS 100 lead imports, repeat detection, work order conflict and period boundaries');
  }
  {
    const {projectAction,projectOptions,projectLines}=await import('../lib/city-project-money.ts');
    const {projectTotals}=await import('../lib/city-work-fields.ts');
    const board=async (actor=user)=>inContext(db=>listWork(db,org,actor,actor===user?'finance':'sales','board',false),actor);
    const card=(await board()).items.find(i=>i.category==='Προσφορά');
    assert.equal(card.money.length,1);
    assert.equal(card.money[0].draft,false);
    assert.equal(projectTotals(card.money)[0][1].due,12412n);
    const firstOfferRows=(await workspace()).receivables.filter(r=>r.agreement_id===card.money[0].agreement);
    assert.equal(firstOfferRows.length,1);
    assert.equal(firstOfferRows[0].email_status,'queued');
    assert.equal((await board(salesperson)).items[0].money,undefined);
    assert.deepEqual(await inContext(db=>projectLines(db,org,[card.id]),salesperson),[]);
    await assert.rejects(work({...card,client_id:null}),{code:'23503'});
    const extra=await act({...form,title:'Extra work',intent:'finalize'});
    const read=async()=> (await board()).items.find(i=>i.id===card.id).money;
    const available=async()=> (await inContext(db=>projectOptions(db,org,card.id))).options;
    const choice=(await available()).find(a=>a.id===extra.id);
    const add={id:card.id,version:card.version,action:'link',agreement:choice.id,agreementVersion:choice.version,kind:'extra',deposit:true};
    const link=(input,actor=user)=>inContext(db=>projectAction(db,org,input),actor);
    await assert.rejects(link(add,salesperson));
    await assert.rejects(link({...add,kind:'base'}),{status:409});
    await assert.rejects(link({...add,agreementVersion:0}),{status:409});
    const competing=await Promise.allSettled([link(add),link(add)]);
    assert.equal(competing.filter(x=>x.status==='fulfilled').length,1,JSON.stringify(competing));
    assert.ok(!(await available()).some(a=>a.id===choice.id));
    const payable=(await workspace()).receivables.find(r=>r.agreement_id===extra.id&&r.ordinal===1);
    const receipt=await act({...collect,receivableId:payable.id,amount:'500'});
    const money=await read();
    const line=money.find(l=>l.kind==='extra');
    assert.deepEqual([line.upfront,line.upfront_paid,line.paid,line.due,line.future],['120000','50000','50000','70000','180000']);
    assert.deepEqual(projectTotals(money),[['EUR',{total:312412n,paid:50000n,due:82412n,held:0n,future:180000n,extras:300000n}]]);
    assert.equal(projectTotals([...money,{...line,currency:'USD'}]).length,2);
    await act({action:'reverse',paymentId:receipt.paymentId,reason:'Project reversal',receivedOn:'2026-12-07'});
    assert.equal(projectTotals(await read())[0][1].paid,0n);
    const detach={action:'unlink',id:card.id,version:card.version,link:line.link};
    await link(detach);
    await assert.rejects(link(detach),{status:409});
    assert.ok((await available()).some(a=>a.id===choice.id));
    assert.equal((await read()).length,1);
    await link(add);
    await assert.rejects(link(detach),{status:409});
    assert.equal((await read()).length,2);
    console.log('PASS project links, concurrent extras, draft exclusion, deposit, reversal, separate currencies, RLS and stale unlink');
  }
  {
    const {teamOperation,notices,markRead,inviteHash}=await import('../lib/city-team.ts');
    const adminId='team-owner',member='team-synthetic-user',address='member@example.test';
    await owner.query("INSERT INTO city_crm.members(organization_id,auth_user_id,role) VALUES($1,$2,'owner')",[org,adminId]);
    const manage=input=>inContext(db=>teamOperation(db,org,'owner',input),adminId);
    const redeem=(token,email=address,actor=member)=>inContext(async db=>(await db.query('SELECT city_crm.team_redeem($1,$2,true) AS ok',[inviteHash(token),email])).rows[0].ok,actor);
    const invite=()=>manage({action:'invite',email:address,role:'operations'});
    await assert.rejects(inContext(db=>teamOperation(db,org,'owner',{action:'list'}),salesperson),{code:'42501'});
    await assert.rejects(manage({action:'invite',email:address,role:'owner'}));
    const a=await invite();
    await manage({action:'revoke',target:a.id});
    assert.equal(await redeem(a.token),false);
    const b=await invite();
    assert.equal(await redeem(b.token,'other@example.test'),false);
    assert.deepEqual((await Promise.all([redeem(b.token),redeem(b.token)])).sort(),[false,true]);
    const list=()=>manage({action:'list'});
    assert.equal((await list()).members.find(m=>m.user===member).role,'operations');
    await assert.rejects(manage({action:'role',target:adminId,role:'viewer',previous:'owner'}));
    await assert.rejects(manage({action:'role',target:member,role:'finance',previous:'sales'}));
    await manage({action:'role',target:member,role:'sales',previous:'operations'});
    await manage({action:'notice',target:member,body:'Private notice'});
    const inbox=actor=>inContext(db=>notices(db,org,actor,true),actor);
    assert.equal((await inbox(salesperson)).items.some(x=>x.title==='Private notice'),false);
    const notice=(await inbox(member)).items.find(x=>x.title==='Private notice');
    assert.ok(notice);
    await inContext(db=>markRead(db,org,[notice.id]),member);
    assert.equal((await inbox(member)).unread,0);
    await inContext(db=>db.query("INSERT INTO city_crm.work_profiles(organization_id,display_name) VALUES($1,'New')",[org]),member);
    await work({...item,id:randomUUID(),assignee:member});
    assert.ok((await inbox(member)).items.some(x=>x.id.startsWith('work:')));
    assert.ok(!(await inbox(member)).items.some(x=>x.id.startsWith('proposal:')));
    await manage({action:'remove',target:member,previous:'sales'});
    assert.equal((await list()).members.some(m=>m.user===member),false);
    assert.equal(await redeem(b.token),false);
    console.log('PASS invitation binding, single redemption, role changes, revocation, inbox privacy and per-user read state');
  }
  {
    const offer=await inContext(db=>addProposal(db,org,{...spec,key:randomUUID(),rate:'24',
      items:[{label:'Project',amount:'3000'}],sections:[{title:'Terms',body:'Original terms',required:true}]}));
    const answers=new FormData();
    answers.set('count','2');answers.set('request','Custom');
    const respond=()=>inContext(db=>respondProposal(db,org,user,offer.id,'accepted','Alice',answers));
    await assert.rejects(respond,/υποχρεωτική/);
    answers.set('term0','yes');
    await respond();
    await assert.rejects(respond);
    const agreement=(await workspace()).agreements.find(a=>a.source_offer===offer.id);
    assert.ok(agreement.finalized_at);
    assert.equal(agreement.settlement,'Custom');
    const {agreementCountSql}=await import('../lib/city-agreement-status.ts');
    const badge=async(actor=user)=>(await inContext(db=>db.query(agreementCountSql,[org]),actor)).rows[0].count;
    const queue=(view,query='',client=null,offset=0,focus=null)=>inContext(
      db=>readFinancialWorkspace(db,org,client,offset,{view,query,focus}));
    const initial=await queue('pending');
    assert.equal(initial.matches,await badge());
    assert.equal(initial.matches,initial.counts.pending);
    assert.equal(await badge(salesperson),0);
    assert.equal(agreement.attention,'settlement');
    assert.deepEqual(agreement.original_plan,agreement.draft_plan);
    assert.ok((await queue('settlement')).agreements.some(a=>a.id===agreement.id));
    assert.ok(!(await queue('final')).agreements.some(a=>a.id===agreement.id));
    assert.deepEqual(agreement.draft_plan.map(row=>row.amountCents),['148800','223200']);
    const save={...form,id:agreement.id,version:agreement.version,intent:'finalize',amount:'3720',vat:'720',
      vatIncluded:true,installments:[],noEmail:true};
    await assert.rejects(act(save),/διακανονισμού/);
    assert.equal(await badge(),initial.matches);
    await act({...save,resolution:'fallback'});
    assert.equal(await badge(),initial.matches-1);
    assert.equal((await queue('pending')).matches,initial.matches-1);
    assert.equal((await queue('final','',created,0,agreement.id)).agreements[0].id,agreement.id);
    const installments=(await workspace()).receivables.filter(r=>r.agreement_id===agreement.id);
    assert.equal(installments.length,2);
    assert.equal(installments.filter(r=>r.request_id).length,1);
    assert.equal(installments[0].email_status,null);
    const current=(await workspace()).agreements.find(a=>a.id===agreement.id);
    const pending=installments.find(r=>!r.request_id);
    const revise=(id,amount)=>act({action:'revise_pending',id:agreement.id,version:current.version,
      rows:[{id,amount,label:'Balance',dueOn:'2032-01-19'}]});
    await assert.rejects(revise(installments.find(r=>r.request_id).id,'1488'));
    await assert.rejects(revise(pending.id,'2233'));
    await revise(pending.id,'2232');
    await assert.rejects(revise(pending.id,'2232'));
    const updated=(await workspace()).receivables.find(r=>r.id===pending.id);
    assert.equal(updated.label,'Balance');
    assert.equal(updated.due_on,'2032-01-19');
    assert.equal(updated.request_id,null);
    assert.equal((await inContext(db=>db.query('SELECT * FROM city_crm.office_events'),salesperson)).rowCount,0);
  }
  {
    const {vatClient,vatKey}=await import('../lib/city-approved-vat.ts');
    const identity={country:'EL',vat:'709123458'};
    const manual={...identity,source:'manual',address:'Example street 9'};
    const check=async (source,status,age='0 seconds')=>owner.query(`
      INSERT INTO city_crm.client_vat_checks(organization_id,provider,subject_key,request_id,result,requested_at)
      VALUES ($1,$2,$3,$4,$5,now()-$6::interval) ON CONFLICT (organization_id,provider,subject_key)
      DO UPDATE SET result=excluded.result,requested_at=excluded.requested_at`,
      [org,source,vatKey(identity),randomUUID(),{identity,source,result:{status}},age]);
    const accept=(input=manual)=>inContext(db=>approvedVat(db,org,input),salesperson);
    await assert.rejects(accept(),{status:409});
    await check('gemi','not_found');
    await assert.rejects(accept(),{status:409});
    for (const status of ['unavailable','valid','pending','needs_review']){
      await check('vies',status);
      await assert.rejects(accept(),{status:409});
    }
    await check('vies','invalid','25 hours');
    await assert.rejects(accept(),{status:409});
    await check('vies','invalid');
    await assert.rejects(accept({...manual,vat:'709123459'}),{status:409});
    await assert.rejects(accept({...manual,address:'a'.repeat(301)}),{status:400});
    assert.equal((await accept()).source,'manual');
    const {rows:[lead]}=await owner.query(`INSERT INTO city_crm.leads
      (organization_id,company_name,source,idempotency_key) VALUES($1,'Manual lead','manual',$2)
      RETURNING id,version`,[org,randomUUID()]);
    const convertManual=()=>inContext(async db=>convertLead(db,org,salesperson,lead.id,lead.version,
       await approvedVat(db,org,manual),{name:'Manual client',city:'Athens'}),salesperson);
    const pair=await Promise.all([convertManual(),convertManual()]);
    assert.equal(pair.filter(c=>c.created).length,1);
    const profile=await inContext(db=>vatClient(db,org,identity),salesperson);
    assert.equal(profile.id,pair[0].id);
    assert.equal(profile.name,'Manual client');
    assert.equal(await inContext(db=>vatClient(db,org,identity),user),null);
    const {rows:[saved]}=await owner.query(`SELECT b.registry_data,b.registry_source,b.billing_address,l.status
      FROM city_crm.client_billing_profiles b JOIN city_crm.leads l ON l.client_id=b.client_id
      WHERE b.organization_id=$1 AND l.id=$2`,[org,lead.id]);
    assert.deepEqual(saved,{registry_data:null,registry_source:'manual',billing_address:manual.address,status:'qualified'});
    console.log('PASS manual VAT requires two recent negative results, isolates access and saves one profile');
  }
  {
    const {leadPage}=await import('../lib/city-lead-page.ts');
    const {saveLeadContact,wakeLeadContacts}=await import('../lib/city-lead-followup.ts');
    const name='Contact-'+randomUUID();
    const {rows:[lead]}=await owner.query(`INSERT INTO city_crm.leads
      (organization_id,company_name,phone,created_at,idempotency_key)
      VALUES($1,$2,'2100000000',now()-interval '90 days',$3) RETURNING id,created_at`,[org,name,randomUUID()]);
    const page=(filter='active')=>inContext(db=>leadPage(db,org,name,filter,0),salesperson);
    const save=(input,key=randomUUID(),actor=salesperson)=>inContext(
      db=>saveLeadContact(db,org,actor,lead.id,key,input),actor);
    const wake=()=>inContext(db=>wakeLeadContacts(db,org),salesperson);
    await inContext(async db=>{
      await db.query('SAVEPOINT messages');
      const {planMessages,queueMessages,messageReport,stopMessages,branded}=await import('../lib/city-messages.ts');
      const act=(note,key=randomUUID(),when)=>saveLeadContact(db,org,admin,lead.id,key,{action:'note',note,when});
      await db.query("UPDATE city_crm.leads SET phone='6912345000' WHERE id=$1",[lead.id]);
      await act('Δεν έστειλα email');
      const check=async()=> (await leadPage(db,org,name,'',0)).leads[0];
      assert.equal((await check()).status,'to_call');
      await act('Έστειλα email');
      assert.equal((await check()).status,'retry');
      const key=randomUUID();
      for(let i=0;i<2;i++)await act('Κάλεσα --- na',key,'2099-01-02T10:00');
      assert.equal((await check()).callback,'2099-01-02T10:00');
      const {readAgenda,renderAgenda}=await import('../lib/city-agenda.ts');
      const agenda=await renderAgenda({...await readAgenda(db,org,'owner','2099-01'),connection:undefined});
      const {agendaPushes}=await import('../lib/city-agenda-push.ts');
      const window=await readAgenda(db,org,'owner','2099-01','2099-01-02');
      const reminders=agendaPushes((await renderAgenda({...window,connection:undefined})).slots,
        Date.parse('2099-01-02T09:30:00+02:00'));
      assert.ok(reminders.some(e=>e.ref.includes(key)&&e.facts.eventTime==='10:00'));
      assert.ok(!JSON.stringify(reminders).includes('6912345000'));
      assert.equal(agenda.slots.filter(s=>s.id===key&&s.time==='10:00'&&s.end==='10:15'&&s.title.includes('6912345000')).length,1);
      const oldEnv={...process.env};
      try{
        process.env.CITY_FINANCIAL_AUTOMATION_ORG=org;
        process.env.CITY_BULKER_AUTH_KEY='test';
        process.env.CITY_FINANCIAL_AUTOMATIONS_PAUSED='false';
        await db.query("INSERT INTO city_crm.office_settings(organization_id,enabled) VALUES($1,true) ON CONFLICT(organization_id) DO UPDATE SET enabled=true",[org]);
        await db.query("UPDATE city_crm.clients SET phone='+30 6912345000' WHERE id=$1",[created]);
        const draft={audience:'all',channel:'sms',subject:'',body:'Γεια {name}'};
        const plan=()=>planMessages(db,org,draft);
        const first=await plan();
        await db.query('SAVEPOINT template_checks');
        const personal={...draft,audience:'single',id:created,source:'client',address:'6912345000'};
        const sms=body=>planMessages(db,org,{...personal,body});
        assert.equal((await sms('x'.repeat(158)+'€')).preview.parts,1);
        await assert.rejects(sms('x'.repeat(159)+'€'),{status:409});
        await assert.rejects(sms('x'.repeat(156)+'{company}'),{status:409});
        await assert.rejects(sms('🙂'),{status:409});
        await assert.rejects(planMessages(db,org,{...draft,body:'https://meet.google.com/abc-defg-hij'}),{status:409});
        await assert.rejects(planMessages(db,org,{...draft,template:'meet'}),{status:409});
        await assert.rejects(planMessages(db,org,{...personal,template:'offer',body:'{offer_link}',
          values:{offer_link:'https://city.iluma.gr/offer/wrong'}}),{status:409});
        const {templateCopy}=await import('../lib/city-message-templates.ts');
        const proposal=await addProposal(db,org,{...spec,key:randomUUID()});
        const active=(await listProposals(db,org,created)).find(p=>p.id===proposal.id);
        const followUp=await planMessages(db,org,{...personal,...templateCopy('offer','sms'),template:'offer',
          values:{offer_link:active.link}});
        assert.match(followUp.list[0].body,/payments\.example\.test\/offer\/[\w-]{22}$/);
        assert.equal(followUp.list[0].parts,1);
        assert.equal(followUp.list[0].body.length,129);
        await assert.rejects(planMessages(db,org,{...draft,body:active.link}),{status:409});
        await db.query("UPDATE city_crm.clients SET email=NULL WHERE id=$1",[created]);
        await assert.rejects(sms('Email {email}'),{status:409});
        const notice=await planMessages(db,org,{...personal,template:'visit',body:'{date} {time} {address}',
          values:{date:'2027-01-15',time:'11:30',address:'Athens'}});
        assert.equal(notice.list[0].body,'15/01/2027 11:30 Athens');
        await db.query('ROLLBACK TO SAVEPOINT template_checks');
        assert.ok(first.preview.duplicates>=1);
        assert.equal(first.list.filter(r=>r.address==='306912345000').length,1);
        const batch=randomUUID();
        for(let i=0;i<2;i++)await queueMessages(db,org,admin,draft,batch,first.preview.digest);
        assert.equal((await messageReport(db,org,batch))[0].pending,first.list.length);
        await stopMessages(db,org,batch);
        assert.equal((await messageReport(db,org,batch))[0].pending,0);
        await act('--- ni');
        assert.equal((await check()).status,'lost');
        const bl=randomUUID();
        await act('--- bl',bl);await act('--- bl',bl);
        assert.equal(await check(),undefined);
        assert.equal((await plan()).list.some(r=>r.address==='306912345000'),false);
        await assert.rejects(queueMessages(db,org,admin,draft,randomUUID(),first.preview.digest),{status:409});
        assert.ok(branded('Subject','<script>').includes('&lt;script&gt;'));
      }finally{process.env=oldEnv}
      await db.query('ROLLBACK TO SAVEPOINT messages');
      console.log('PASS command replay, callback, notes, blacklist, branded messages, deduplication and cancellation');
    },admin);
    const memo={action:'note',note:'First audit'};
    const plan={action:'schedule',on:'2099-02-03',service:'SEO',note:'Next steps',expected_status:'to_call',version:1};
    const noteId=randomUUID(),planId=randomUUID();
    assert.equal((await page()).total,1);
    await assert.rejects(save(memo,randomUUID(),user));
    await Promise.all([save(memo,noteId),save(memo,noteId)]);
    for(const input of [{service:' '},{on:''},{on:'2099-02-30'},{on:'2001-01-02'},{version:2}])
      await assert.rejects(save({...plan,...input}));
    await Promise.all([save(plan,planId),save(plan,planId)]);
    assert.equal((await page()).total,0);
    const scheduled=(await page('booked')).leads[0];
    assert.deepEqual(scheduled.notes.map(n=>n.text),['Next steps','First audit']);
    assert.equal(scheduled.contact.on,plan.on);
    assert.equal(scheduled.timer_started_at,null);
    assert.equal(await wake(),0);
    const {rows:[job]}=await owner.query('SELECT wake_at FROM city_crm.lead_followups WHERE id=$1',[planId]);
    assert.equal(job.wake_at.toISOString(),'2099-02-01T22:00:00.000Z');
    await save({...plan,expected_status:'booked',version:2,note:'',on:'2099-07-12'});
    assert.ok((await owner.query('SELECT cancelled_at FROM city_crm.lead_followups WHERE id=$1',[planId])).rows[0].cancelled_at);
    const {rows:[summer]}=await owner.query(`SELECT wake_at FROM city_crm.lead_followups WHERE lead_id=$1 AND cancelled_at IS NULL`,[lead.id]);
    assert.equal(summer.wake_at.toISOString(),'2099-07-10T21:00:00.000Z');
    const due=()=>owner.query("UPDATE city_crm.lead_followups SET wake_at=now()-interval '1 second' WHERE lead_id=$1 AND cancelled_at IS NULL RETURNING wake_at",[lead.id]);
    const {rows:[started]}=await due();
    assert.equal((await Promise.all([wake(),wake()])).reduce((a,b)=>a+b),1);
    assert.equal(await wake(),0);
    const back=(await page()).leads[0];
    assert.deepEqual([back.id,back.phone,back.status,back.contact.activated],[lead.id,'2100000000','to_call',true]);
    assert.equal(Date.parse(back.created_at),lead.created_at.getTime());
    assert.equal(Date.parse(back.timer_started_at),started.wake_at.getTime());
    assert.deepEqual(back.notes,scheduled.notes);
    const leadPush=async()=> (await inContext(db=>db.query(claimSql.replace('LIMIT 8','LIMIT 1000'),
      [org,salesperson,device,false]),salesperson)).rows.filter(r=>r.event_key.startsWith('lead:'+lead.id+':'));
    const [returnedLead]=await leadPush();
    const returnedDetails=await factsFor(returnedLead.event_key,salesperson);
    assert.equal(returnedDetails.followup,true);
    assert.equal(returnedDetails.service,'SEO');
    assert.equal((await leadPush()).length,0);
    await save({...plan,version:back.version,note:''});
    await due();
    await inContext(db=>db.query("UPDATE city_crm.leads SET status='lost' WHERE id=$1",[lead.id]),salesperson);
    assert.equal(await wake(),0);
    assert.equal((await page()).total,0);
    await save({...memo,note:'No interest'});
    assert.equal((await page('lost')).leads[0].notes.length,3);
    await inContext(db=>db.query("UPDATE city_crm.leads SET status='retry' WHERE id=$1",[lead.id]),salesperson);
    assert.equal((await page()).retry,1);
    const {savedMeetings,linkedEvent,googleMeeting,loadMeetings}=await import('../lib/city-lead-meetings.ts');
    const {appointmentId,calendarItemId}=await import('../lib/city-calendar.ts');
    const {rows:[change]}=await inContext(db=>db.query(`INSERT INTO city_crm.activities
      (organization_id,lead_id,actor_user_id,kind,outcome,note,idempotency_key)
      VALUES ($1,$2,$3,'status_change','retry','',$4) RETURNING occurred_at`,[org,lead.id,salesperson,randomUUID()]),salesperson);
    const calling=(await page()).leads[0];
    assert.equal(Date.parse(calling.call_started_at),change.occurred_at.getTime());
    assert.equal(calling.has_meeting,false);
    const original='2099-01-20T14:30';
    const id=appointmentId(org,lead.id,'meet',original);
    const linked={kind:'calendar',id:calendarItemId(id),lead_id:lead.id,version:0,title:'Meet · Demo',
      due_at:original,priority:2,stage:'Ραντεβού',notes:'https://meet.google.com/test\nhttps://calendar.google.com/example'};
    await work(linked);
    await work({...linked,version:1,due_at:'2099-01-21T15:00'});
    assert.equal((await page()).leads[0].has_meeting,true);
    const data=await inContext(db=>savedMeetings(db,org,[lead.id]),salesperson);
    assert.equal(data.rows.length,1);
    assert.deepEqual(linkedEvent(org,data.rows[0]),{id,kind:'meet'});
    assert.equal(linkedEvent(randomUUID(),data.rows[0]),null);
    const local=await loadMeetings({...data,connection:undefined});
    assert.equal(local[lead.id][0].unconfirmed,true);
    assert.equal(local[lead.id][0].meet,'https://meet.google.com/test');
    const updated=googleMeeting({id,start:{dateTime:'2099-01-22T21:00:00+02:00'},end:{dateTime:'2099-01-22T22:00:00+02:00'},
      htmlLink:'javascript:alert(1)',hangoutLink:'https://meet.google.com.example.org/test',location:' Athens ',
      conferenceData:{entryPoints:[{entryPointType:'video',uri:'https://meet.google.com/changed'}]}},id);
    assert.equal(updated.starts,Date.parse('2099-01-22T19:00:00Z'));
    assert.equal(updated.calendar,null);
    assert.equal(updated.meet,'https://meet.google.com/changed');
    assert.equal(updated.location,'Athens');
    assert.equal(googleMeeting({id,status:'cancelled'},id),null);
    assert.throws(()=>googleMeeting({id:'another'},id));
    const {readAgenda,renderAgenda}=await import('../lib/city-agenda.ts');
    const {removeSlot}=await import('../lib/city-agenda-remove.ts');
    const {reserveBooking,releaseBooking,bookingTarget}=await import('../lib/city-bookings.ts');
    assert.throws(()=>bookingTarget({client:created,lead:lead.id}),{status:400});
    assert.throws(()=>bookingTarget({}),{status:400});
    await inContext(async db=>{
      await db.query('SAVEPOINT client_demo');
      await db.query("INSERT INTO city_crm.calendar_connection(organization_id,encrypted) VALUES($1,'dummy') ON CONFLICT DO NOTHING",[org]);
      await db.query("SELECT set_config('app.city_user_id',$1,true)",[salesperson]);
      const lease=randomUUID();
      const input={client:created,kind:'meet',when:'2099-01-18T12:15',minutes:30,guest:'demo@example.test'};
      const booking=await reserveBooking(db,org,input,lease);
      assert.equal(booking.clientId,created);
      assert.equal(booking.leadId,null);
      assert.deepEqual(booking.event.attendees,[{email:input.guest}]);
      assert.notEqual(booking.event.id,appointmentId(org,created,'meet',input.when));
      await assert.rejects(reserveBooking(db,org,{...input,when:'2099-01-19T13:00'},randomUUID()),{status:409});
      await saveWork(db,org,{...linked,id:booking.id,lead_id:null,client_id:created,due_at:input.when});
      await releaseBooking(db,org,booking,lease);
      const snap=await savedMeetings(db,org,[created],'client');
      assert.equal(snap.rows.filter(r=>r.id===booking.id).length,1);
      assert.deepEqual(linkedEvent(org,snap.rows.find(r=>r.id===booking.id)),{id:booking.event.id,kind:'meet'});
      const meetings=await loadMeetings({...snap,connection:undefined});
      assert.equal(meetings[created][0].meet,'https://meet.google.com/test');
      const grid=await renderAgenda({...await readAgenda(db,org,'sales','2099-01'),connection:undefined});
      assert.ok(grid.slots.some(s=>s.id===booking.id&&s.linked&&s.time==='12:15'));
      await db.query('UPDATE city_crm.leads SET client_id=$1 WHERE id=$2',[created,lead.id]);
      const visit=await reserveBooking(db,org,{...input,kind:'visit',guest:'',location:'Athens'},lease);
      assert.equal(visit.event.attendees,undefined);
      assert.equal(visit.event.location,'Athens');
      assert.ok(visit.snapshots.rows.some(r=>r.id===linked.id));
      await assert.rejects(reserveBooking(db,org,{...input,client:undefined,lead:lead.id},randomUUID()),{status:409});
      const removal={kind:'calendar',id:booking.id,version:1,reason:'demo',google:true};
      assert.deepEqual(await removeSlot(db,org,removal),[{kind:'calendar',target:booking.id}]);
      await db.query('ROLLBACK TO SAVEPOINT client_demo');
    },admin);
    console.log('PASS Client-only appointments, calendar links, opt-in and shared booking protection with converted leads');
    const {recordCancellations}=await import('../lib/city-calendar-cancellations.ts');
    const {upcomingBookings}=await import('../lib/city-calendar-sync.ts');
    const {bookingUntil}=await import('../lib/city-agenda-fields.ts');
    const {book}=await import('../lib/city-calendar.ts');
    const {bookingSlot}=await import('../lib/city-bookings.ts');
    await inContext(async db=>{
      await db.query('SAVEPOINT google_sync');
      const encrypted=encryptIntegrationCredentials(org,'calendar',{refresh_token:'fixture'});
      await db.query(`INSERT INTO city_crm.calendar_connection(organization_id,encrypted) VALUES($1,$2)
        ON CONFLICT(organization_id) DO UPDATE SET encrypted=EXCLUDED.encrypted`,[org,encrypted]);
      await db.query("SELECT set_config('app.city_user_id',$1,true)",[salesperson]);
      const beforeFetch=globalThis.fetch;
      let reply='active',calendarReadable=true,listed=[],listRequested=false;
      const changes=[],inserted=[];
      const persist=async(items,revision)=>changes.push(await recordCancellations(db,org,items,revision));
      const stamp=Date.parse('2099-01-01T10:00:00Z');
      globalThis.fetch=async (url,options)=>{
        const u=new URL(url);
        if(u.hostname==='oauth2.googleapis.com')return Response.json({access_token:'fixture'});
        assert.equal(u.hostname,'www.googleapis.com');
        if(options.method==='POST'){
          const event=JSON.parse(options.body);
          inserted.push(event.id);
          return Response.json({id:event.id,htmlLink:'https://calendar.google.com/fixture',status:'confirmed'});
        }
        assert.equal(options.method??'GET','GET');
        if(u.pathname.endsWith('/events')){
          if(!calendarReadable)return new Response(null,{status:403});
          if(u.searchParams.get('fields')==='kind')return Response.json({kind:'calendar#events'});
          listRequested=u.searchParams.get('showDeleted')==='true';
          return Response.json({items:listed});
        }
        const remoteId=u.pathname.split('/').pop();
        if(typeof reply==='number')return new Response(null,{status:reply});
        if(reply==='timeout')throw Error('offline');
        if(reply==='mismatch')return Response.json({id:'another',status:'cancelled'});
        if(reply==='cancelled')return Response.json({id:remoteId,status:'cancelled'});
        return Response.json({id:remoteId,status:'confirmed',start:{dateTime:'2099-01-25T10:00:00+02:00'},
          end:{dateTime:'2099-01-25T10:30:00+02:00'}});
      };
      try {
        for(const target of [{lead:lead.id,kind:'meet',when:original},{client:created,kind:'visit',when:'2099-01-24T11:15'}]){
          const source=target.client?'client':'lead',key=target.client??target.lead;
          const input={...target,minutes:30,location:'Athens'}, lease=randomUUID();
          const hold=await reserveBooking(db,org,input,lease);
          const base=await bookingSlot(db,org,hold);
          assert.equal(base.attempt,0);
          const workRow={...linked,lead_id:target.lead??null,client_id:target.client??null,id:base.id,due_at:target.when};
          if(target.client)await saveWork(db,org,workRow);
          const snapshot=()=>savedMeetings(db,org,[key],source);
          const snap=await snapshot(),row=snap.rows.find(r=>r.id===base.id);
          assert.ok(row);
          const fetchOne=()=>loadMeetings({...snap,rows:[row]},true,persist);
          reply='active';
          assert.equal((await fetchOne())[key][0].starts,Date.parse('2099-01-25T08:00:00Z'));
          const count=changes.length;
          for(reply of [403,429,503,'timeout','mismatch',404,410]){
            calendarReadable=false;
            const pending=(await fetchOne())[key];
            assert.ok(pending[0].unconfirmed);
            assert.ok(bookingUntil(pending,stamp)>stamp);
            assert.equal(changes.length,count);
          }
          calendarReadable=true;
          assert.equal(await recordCancellations(db,org,[{id:row.id,version:row.version+1}],snap.connection.revision),0);
          assert.equal(await recordCancellations(db,org,[row],'stale-connection'),0);
          reply='cancelled';
          const available=await fetchOne();
          assert.equal(bookingUntil(available[key]??[],stamp),stamp);
          assert.equal(changes.at(-1),1);
          assert.equal(await recordCancellations(db,org,[row],snap.connection.revision),0);
          assert.equal((await snapshot()).rows.some(r=>r.id===base.id),false);
          const archive=await listWork(db,org,salesperson,'sales','calendar',true);
          assert.equal(archive.items.find(r=>r.id===base.id).stage,'Ακυρώθηκε');
          assert.equal((await db.query('SELECT 1 FROM city_crm.calendar_removals WHERE organization_id=$1 AND target=$2',[org,base.id])).rowCount,0);
          const retry=await bookingSlot(db,org,hold);
          assert.equal(retry.attempt,1);
          assert.notEqual(retry.id,base.id);
          assert.deepEqual(await bookingSlot(db,org,hold),retry);
          if(target.lead)assert.equal(retry.event.conferenceData.createRequest.requestId,retry.event.id);
          const result=await book(retry.event,{refresh_token:'fixture'});
          assert.equal(result.url,'https://calendar.google.com/fixture');
          assert.equal(inserted.at(-1),retry.event.id);
          await saveWork(db,org,{...workRow,id:retry.id},retry.attempt);
          const after=await snapshot();
          assert.equal(linkedEvent(org,after.rows.find(r=>r.id===retry.id)).id,retry.event.id);
          const worklist=await listWork(db,org,salesperson,'sales','calendar',false);
          assert.equal(worklist.items.find(r=>r.id===retry.id).calendarLinked,true);
          assert.ok((await upcomingBookings(db,org)).rows.some(r=>r.id===retry.id));
          if(target.client){
            await db.query('UPDATE city_crm.leads SET client_id=$1 WHERE id=$2',[created,lead.id]);
            const cross=await savedMeetings(db,org,[lead.id],'lead');
            assert.ok(cross.rows.some(r=>r.id===retry.id));
            listed=[{id:retry.event.id,status:'cancelled'}];
            const grid=await renderAgenda(await readAgenda(db,org,'sales','2099-01'),persist);
            assert.ok(listRequested);
            assert.equal(grid.slots.some(s=>s.id===retry.id),false);
            assert.equal((await snapshot()).rows.some(r=>r.id===retry.id),false);
          }else{
            // A moved event won't appear in the old month. Absence isn't cancellation.
            await renderAgenda(await readAgenda(db,org,'sales','2099-01'),persist);
            assert.ok((await snapshot()).rows.some(r=>r.id===retry.id));
            reply=404;
            await loadMeetings(after,true,persist);
            assert.equal((await snapshot()).rows.some(r=>r.id===retry.id),false);
          }
          assert.equal((await bookingSlot(db,org,hold)).attempt,2);
          await releaseBooking(db,org,hold,lease);
        }
        assert.equal(inserted.length,2);
        await db.query("SELECT set_config('app.city_user_id',$1,true)",[user]);
        assert.equal(await upcomingBookings(db,org),undefined);
      }finally{
        globalThis.fetch=beforeFetch;
        await db.query('ROLLBACK TO SAVEPOINT google_sync');
      }
    },admin);
    console.log('PASS Google cancellations, connection failures, moved events, cross-contact sync, same-time rebooking and retries');
    const calendar=()=>inContext(db=>readAgenda(db,org,'sales','2099-01'),salesperson);
    const month=await calendar();
    const localGrid=await renderAgenda({...month,connection:undefined});
    assert.ok(localGrid.slots.some(s=>s.id===linked.id&&s.day==='2099-01-21'&&s.time==='15:00'&&s.linked));
    await inContext(async db=>{
      await db.query('SAVEPOINT orphan');
      const list=async archived=>(await listWork(db,org,salesperson,'sales','calendar',archived)).items.find(w=>w.id===linked.id);
      for(const archived of [false,true]){
        await db.query('SAVEPOINT variant');
        if(archived)await saveWork(db,org,{...linked,version:2,archived:true});
        await db.query('UPDATE city_crm.leads SET deleted_at=now(),deleted_by=$3 WHERE organization_id=$1 AND id=$2',[org,lead.id,salesperson]);
        const orphan=await list(archived);
        assert.equal(orphan.company_name,null);
        assert.equal(orphan.calendarLinked,true);
        const item={kind:'calendar',id:linked.id,version:orphan.version,reason:'demo',google:archived};
        assert.deepEqual(await removeSlot(db,org,item),archived?[{kind:'calendar',target:item.id}]:[]);
        assert.equal(await list(true),undefined);
        assert.equal(await list(false),undefined);
        await db.query('ROLLBACK TO SAVEPOINT variant');
      }
      await db.query('ROLLBACK TO SAVEPOINT orphan');
    },salesperson);
    console.log('PASS Calendar management removes active and archived orphan meetings with explicit Google opt-in');
    const remove={kind:'calendar',id:linked.id,version:2,reason:'demo',google:false};
    await assert.rejects(inContext(db=>removeSlot(db,org,{...remove,version:1}),salesperson),{status:409});
    assert.deepEqual(await inContext(db=>removeSlot(db,org,remove),salesperson),[]);
    assert.equal((await calendar()).work.some(w=>w.id===linked.id),false);
    assert.equal((await calendar()).pending.length,0);
    const visitId=calendarItemId(appointmentId(org,lead.id,'visit',original));
    await work({...linked,id:visitId});
    const approved={...remove,id:visitId,version:1,google:true};
    assert.deepEqual(await inContext(db=>removeSlot(db,org,approved),salesperson),[{kind:'calendar',target:visitId}]);
    assert.ok((await calendar()).pending.some(row=>row.target===visitId));
    assert.equal((await page()).leads[0].has_meeting,false);
    console.log('PASS call start, meeting ownership, reschedule, cancellation, safe links and local fallback');
    await inContext(async db=>{
      await db.query('SAVEPOINT contact_test');
      const id=randomUUID();
      await db.query("UPDATE city_crm.leads SET status='booked' WHERE id=$1",[lead.id]);
      await db.query(`INSERT INTO city_crm.lead_followups
        (organization_id,id,lead_id,google_url,attempts,sync_after,service,company_name,contact_on,wake_at)
        VALUES ($1,$2,$3,'https://calendar.google.com/example',1,NULL,'SEO','Example',current_date+10,now()+interval '9 days')`,[org,id,lead.id]);
      await db.query('SAVEPOINT implicit_change');
      await db.query("UPDATE city_crm.leads SET status='retry' WHERE id=$1",[lead.id]);
      const review=()=>readAgenda(db,org,'sales','2099-01');
      assert.ok((await review()).reviews.some(r=>r.id===id));
      assert.deepEqual(await removeSlot(db,org,{action:'resolve',kind:'contact',id,google:false}),[]);
      assert.equal((await review()).reviews.some(r=>r.id===id),false);
      assert.equal((await review()).pending.some(r=>r.target===id),false);
      await db.query('ROLLBACK TO SAVEPOINT implicit_change');
      await db.query("UPDATE city_crm.leads SET status='retry' WHERE id=$1",[lead.id]);
      assert.deepEqual(await removeSlot(db,org,{action:'resolve',kind:'contact',id,google:true}),[{kind:'contact',target:id}]);
      assert.ok((await review()).pending.some(r=>r.target===id));
      await db.query('ROLLBACK TO SAVEPOINT implicit_change');
      assert.deepEqual(await removeSlot(db,org,{kind:'contact',id,reason:'demo',google:false}),[]);
      const {rows:[cancelled]}=await db.query(`SELECT f.cancelled_at,f.sync_after,l.status FROM city_crm.lead_followups f
        JOIN city_crm.leads l ON l.id=f.lead_id AND l.organization_id=f.organization_id WHERE f.id=$1`,[id]);
      assert.ok(cancelled.cancelled_at);
      assert.equal(cancelled.sync_after,null);
      assert.equal(cancelled.status,'to_call');
      await db.query('ROLLBACK TO SAVEPOINT contact_test');
    },salesperson);
    const {rows:[day]}=await owner.query("SELECT ((now() AT TIME ZONE 'Europe/Athens')::date+1)::text AS tomorrow");
    await save({...plan,expected_status:'retry',on:day.tomorrow,version:(await page()).leads[0].version});
    assert.equal((await page()).to_call,1);
    assert.equal((await leadPush()).length,1);
    await save({...plan,version:(await page()).leads[0].version});
    await inContext(db=>db.query("UPDATE city_crm.leads SET client_id=$2,status='qualified' WHERE id=$1",[lead.id,created]),salesperson);
    await due();
    assert.equal(await wake(),0);
    assert.equal((await page()).total,0);
    assert.equal((await page('')).leads[0].status,'qualified');
    console.log('PASS lead notes, active queue, Athens contact dates, return once, timer alerts, cancellation and conversion');
  }
  {
    const {agreementCountSql}=await import('../lib/city-agreement-status.ts');
    const badge=async()=>(await inContext(db=>db.query(agreementCountSql,[org]))).rows[0].count;
    const start=await badge();
    const prefix=randomUUID();
    const queue=(view,offset=0,focus=null,q=prefix)=>inContext(db=>readFinancialWorkspace(db,org,created,offset,{view,focus,query:q}));
    const save={...form,title:prefix+' older',intent:'draft'};
    const old=await act(save);
    assert.equal(await badge(),start);
    // A legacy draft may have several proposal links. Each agreement counts just once.
    await owner.query(`INSERT INTO city_crm.proposals
      (organization_id,series,revision,client_id,title,description,items,amount_cents,vat_cents,expires_on,author,state,resolved_at,agreement_id)
      SELECT $1,gen_random_uuid(),1,$2,'Test','','[]',300000,0,current_date,$3,'accepted',now(),$4 FROM generate_series(1,2)`,
      [org,created,user,old.id]);
    assert.equal(await badge(),start+1);
    for(let i=0;i<21;i++)await act({...save,title:prefix+' draft '+i});
    const first=await queue('current'),second=await queue('current',20);
    assert.equal(first.matches,22);
    assert.equal(first.agreements[0].id,old.id);
    assert.equal(first.agreements[0].attention,'proposal');
    assert.equal(new Set([...first.agreements,...second.agreements].map(a=>a.id)).size,22);
    assert.equal((await queue('pending')).matches,1);
    assert.equal((await queue('current',0,null,prefix+' DRAFT 0')).matches,1);
    assert.equal((await queue('current',0,second.agreements[1].id)).agreements[0].id,second.agreements[1].id);
    await inContext(db=>db.query(`INSERT INTO city_crm.office_events(organization_id,kind,target,state)
      VALUES($1,'archive',$2,'hidden')`,[org,old.id]));
    assert.equal((await queue('archive')).agreements[0].id,old.id);
    assert.equal((await queue('pending')).matches,0);
    assert.equal(await badge(),start);
    await inContext(db=>db.query("UPDATE city_crm.office_events SET state='visible' WHERE organization_id=$1 AND kind='archive' AND target=$2",[org,old.id]));
    assert.equal(await badge(),start+1);
    await act({...save,id:old.id,version:old.version,intent:'finalize',noEmail:true});
    assert.equal(await badge(),start);
    assert.equal((await queue('pending')).matches,0);
    assert.equal((await queue('final')).matches,1);
    console.log('PASS agreement badge, unique pending rows, older drafts, pagination, archive, search, focus and finalization');
  }
  {
    const {deleteFinancialRecord}=await import('../lib/city-record-deletion.ts');
    const remove=(values,actor=user)=>inContext(db=>deleteFinancialRecord(db,org,{reason:'  demo  ',version:1,...values}),actor);
    const {agreementCountSql}=await import('../lib/city-agreement-status.ts');
    const badge=async()=>(await inContext(db=>db.query(agreementCountSql,[org]))).rows[0].count;
    const start=await badge();
    const offer=await inContext(db=>addProposal(db,org,{...spec,key:randomUUID()}));
    const input={kind:'proposal',id:offer.id,state:'open'};
    await assert.rejects(remove({...input,reason:'  \n'}),/Αιτιολογία/);
    await assert.rejects(remove({...input,reason:'x'.repeat(501)}),/Αιτιολογία/);
    await assert.rejects(remove(input,salesperson),{status:404});
    await assert.rejects(remove({...input,version:2}),{status:409});
    await Promise.all([remove(input),remove(input)]);
    await assert.rejects(inContext(db=>respondProposal(db,org,user,offer.id,'accepted','Demo')));
    assert.ok(!(await inContext(db=>listProposals(db,org))).some(p=>p.id===offer.id));
    const temp=await act({...form,intent:'draft'});
    const linked=(await owner.query(`INSERT INTO city_crm.proposals
     (organization_id,series,revision,client_id,title,description,items,amount_cents,vat_cents,expires_on,author,state,resolved_at,agreement_id)
     VALUES($1,gen_random_uuid(),1,$2,'Demo','','[]',300000,0,current_date,$3,'accepted',now(),$4) RETURNING id`,
     [org,created,user,temp.id])).rows[0];
    assert.equal(await badge(),start+1);
    const accepted={kind:'proposal',id:linked.id,state:'accepted'};
    await assert.rejects(remove(accepted),{status:409});
    await remove({kind:'agreement',id:temp.id,paidCents:'0'});
    assert.equal(await badge(),start);
    await remove(accepted);
    const deal=await act({...form,intent:'finalize',title:randomUUID()});
    const installment=(await inContext(db=>db.query('SELECT id FROM city_crm.financial_receivables WHERE agreement_id=$1 AND ordinal=1',[deal.id]))).rows[0];
    await act({...collect,receivableId:installment.id,amount:'4'});
    const paid={kind:'agreement',id:deal.id,version:deal.version,paidCents:'400'};
    await assert.rejects(remove(paid),/πληρωμές/);
    await assert.rejects(remove({...paid,paidCents:'0',keepPayments:true}),{status:409});
    await remove({...paid,keepPayments:true});
    assert.equal((await inContext(db=>db.query('SELECT 1 FROM city_crm.financial_receivables WHERE agreement_id=$1',[deal.id]))).rowCount,0);
    assert.equal((await inContext(db=>db.query('SELECT 1 FROM city_crm.financial_allocations WHERE receivable_id=$1',[installment.id]))).rowCount,1);
    assert.equal((await owner.query(`SELECT 1 FROM city_crm.financial_receivables r
     JOIN city_crm.financial_payment_requests q ON q.receivable_id=r.id
     LEFT JOIN city_crm.financial_public_links l ON l.request_id=q.id
     LEFT JOIN city_crm.financial_documents d ON d.request_id=q.id
     LEFT JOIN city_crm.financial_email_queue m ON m.document_id=d.id
     WHERE r.agreement_id=$1 AND ((l.request_id IS NOT NULL AND l.revoked_at IS NULL) OR (m.id IS NOT NULL AND m.finished_as IS NULL))`,[deal.id])).rowCount,0);
    for(const source of [monthly,domain]){
      const id=randomUUID(),kind=source.kind==='recurring'?'subscription':'renewal';
      await inContext(db=>writeSubscription(db,org,user,{...source,id}));
      await assert.rejects(remove({kind,id,version:2}),{status:409});
      await remove({kind,id});
      assert.equal((await inContext(db=>db.query('SELECT 1 FROM city_crm.financial_subscriptions WHERE id=$1',[id]))).rowCount,0);
      assert.ok(!(await inContext(db=>dueSubscriptions(db,org))).some(s=>s.id===id));
      const retired=(await inContext(db=>renewalSource(db,org,clock.today))).retired;
      assert.equal(retired.some(s=>s.id===id && s.version===null),kind==='renewal');
    }
    const audit=async actor=>(await inContext(db=>db.query('SELECT reason,actor FROM city_crm.record_deletions'),actor)).rows;
    assert.equal((await audit(user)).length,6);
    assert.ok((await audit(user)).every(r=>r.reason==='demo'&&r.actor===user));
    assert.deepEqual(await audit(salesperson),[]);
    await assert.rejects(inContext(db=>db.query('DELETE FROM city_crm.record_deletions')),{code:'42501'});
    console.log('PASS deletion reason, tenant roles, payment preservation, revocation, stale changes, retries, counters and services');
  }
  {
    const priced={...form,intent:'draft',vatRate:'24',vat:'103.80',amount:'432.50',vatIncluded:false,installments:[]};
    const saved=await act(priced);
    const getDraft=async ()=>(await inContext(db=>db.query(
      'SELECT net_cents,vat_cents,total_cents,vat_rate_bps,vat_included FROM city_crm.financial_agreements WHERE id=$1',[saved.id]))).rows[0];
    const expected={net_cents:'43250',vat_cents:'10380',total_cents:'53630',vat_rate_bps:2400,vat_included:false};
    assert.deepEqual(await getDraft(),expected);
    const included={...priced,id:saved.id,version:saved.version,amount:'536.30',vatIncluded:true};
    await assert.rejects(act({...included,vat:'120'}),/δεν συμφωνεί/);
    await act(included);
    assert.deepEqual(await getDraft(),{...expected,vat_included:true});
    console.log('PASS save, validate and reopen agreement VAT rate with both input modes');
  }
  {
    const before=await inContext(db=>readFinancialOverview(db,org,30));
    const {paymentId:id}=await act({action:'collect',currency:'EUR',method:'cash',receivedOn:asOf.today,amount:'1'});
    const remove=()=>inContext(db=>removeRecord(db,org,{kind:'payment',id,paidCents:'100',confirmReversal:true,reason:'  test  '}));
    await Promise.all([remove(),remove()]);
    assert.equal((await owner.query('SELECT id FROM city_crm.financial_payments WHERE organization_id=$1 AND reversed_payment_id=$2',[org,id])).rowCount,1);
    const after=await inContext(db=>readFinancialOverview(db,org,30));
    assert.deepEqual(after.collections,before.collections);
    assert.equal(await factsFor('payment:'+id),undefined);
    console.log('PASS concurrent deletion restores overview totals and leaves one reversal');
  }
  console.log('PASS existing CRM SQL, financial actions, roles, rounding into installments, retries, credit, reversal');
} finally { await writer.end();await owner.end(); }

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { registerHooks } from 'node:module';
import { randomUUID } from 'node:crypto';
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
  const act = (action,key=randomUUID()) => inContext(db=>applyFinancialAction(db,org,user,key,financialAction({clientId:created,...action})));
  const workspace = actor => inContext(db=>readFinancialWorkspace(db,org,created,0),actor);
  const form={action:'save',title:'Test agreement',agreedOn:'2026-12-01',currency:'EUR',amount:'3000',vat:'0',vatIncluded:true,
    recipientEmail:'demo@example.test',installments:[{label:'Start',basis:'percent',value:'40'},{label:'Milestone',basis:'percent',value:'30'},
      {label:'Handover',basis:'percent',value:'30',activateOn:'2026-12-03'}]};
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
  const { getFinancialDocument,persistDocumentPdf } = await import('../lib/city-financial-documents.ts');
  const { claimFinancialEmail,sendFinancialEmail,finishFinancialEmail } = await import('../lib/city-financial-mail.ts');
  const { saveBankAccount,bankAccounts,submitBankTransfer,listBankSubmissions,reviewBankSubmission,getBankPdf } =
    await import('../lib/city-bank-transfers.ts');
  const {paymentPortalConfig,verifyPaymentLink,readPublicRequest} = await import('../lib/city-payment-links.ts');

  process.env.CITY_FINANCIAL_AUTOMATION_ORG=org;
  process.env.CITY_FINANCIAL_AUTOMATION_ACTOR=user;
  process.env.CITY_PAYMENT_LINK_KEY='c'.repeat(64);
  process.env.CITY_PAYMENT_PORTAL_ORIGIN='https://payments.example.test';
  const config=paymentPortalConfig();
  const linkData=(await workspace()).receivables[0];
  const token=linkData.payment_url.split('/').pop();
  const nonce=verifyPaymentLink(token,config);
  assert.ok(nonce);
  assert.equal(verifyPaymentLink(token+'A',config),null);
  const pdf=await inContext(async db=>persistDocumentPdf(db,org,await getFinancialDocument(db,org,linkData.document_id)));
  assert.equal(pdf.toString('latin1',0,5),'%PDF-');
  assert.ok(pdf.length>512);
  assert.deepEqual((await inContext(db=>getFinancialDocument(db,org,linkData.document_id))).pdf,pdf);
  await inContext(db=>saveBankAccount(db,org,{action:'create',name:'Demo Bank',beneficiary:'Demo',iban:'GB82 WEST 1234 5698 7654 32',currency:'EUR'}));
  const [bank]=await inContext(db=>bankAccounts(db,org,'EUR'));
  const fields=new FormData();
  fields.append('bank',bank.id);
  fields.append('amount','125.05');
  fields.append('date','2026-12-07');
  assert.equal((await inContext(db=>submitBankTransfer(db,org,nonce,fields,pdf))).created,true);
  assert.equal((await inContext(db=>submitBankTransfer(db,org,nonce,fields,pdf))).created,false);
  assert.equal((await workspace()).totals[0].collected_cents,'50000');
  const [pending]=(await inContext(db=>listBankSubmissions(db,org,0))).submissions;
  assert.equal(pending.state,'pending');
  assert.equal(pending.declared_cents,'12505');
  assert.equal((await inContext(db=>getBankPdf(db,org,user,pending.id))).status,200);
  const confirmation={id:pending.id,action:'confirm',amount:'115',receivedOn:'2026-12-07',sendReceipt:true};
  const confirmations=await Promise.allSettled([
    inContext(db=>reviewBankSubmission(db,org,user,confirmation)),
    inContext(db=>reviewBankSubmission(db,org,user,confirmation))
  ]);
  assert.equal(confirmations.filter(result=>result.status==='fulfilled').length,1);
  assert.equal(confirmations.filter(result=>result.status==='rejected'&&result.reason.status===409).length,1);
  assert.equal((await workspace()).totals[0].collected_cents,'61500');

  const mailFrom='Test <test@example.test>';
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
  console.log('PASS bank confirmation, immutable PDF, nonduplicating email retry, link revocation and renewal');
  console.log('PASS existing CRM SQL, financial actions, roles, rounding into installments, retries, credit, reversal');
} finally { await writer.end();await owner.end(); }

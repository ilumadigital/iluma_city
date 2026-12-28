// Use the hosted runner's Chrome and the short-lived, authenticated staging session.
// The pipe is private to this process. No network debugging port, cookies or screenshots in logs.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {once} from 'node:events';

export async function checkLayouts({origin,clientId,cookies,payment,offer}){
 assert.equal(origin,'http://127.0.0.1:3316');
 assert.equal(new URL(payment).origin,origin);
 assert.equal(new URL(offer).origin,origin);
 const profile=await mkdtemp(join(tmpdir(),'city-chrome-'));
 const chrome=spawn('google-chrome',['--headless','--disable-gpu','--no-first-run',
  '--disable-background-networking','--user-data-dir='+profile,'--remote-debugging-pipe','about:blank'],
  {stdio:['ignore','ignore','ignore','pipe','pipe']});
 let serial=0,buffer='',sessionId;
 const calls=new Map();
 chrome.stdio[4].setEncoding('utf8');
 chrome.stdio[4].on('data',data=>{
  const messages=(buffer+data).split('\0'); buffer=messages.pop();
  for(const raw of messages){
   if(!raw)continue;
   const reply=JSON.parse(raw);
   calls.get(reply.id)?.(reply);
  }
 });
 function send(method,params={},timeoutMs=15000){
  return new Promise((resolve,reject)=>{
   const id=++serial;
   const timer=setTimeout(()=>reject(Error(method+' timeout')),timeoutMs);
   calls.set(id,reply=>{
    clearTimeout(timer);calls.delete(id);
    if(reply.error)reject(Error(method+' failed'));else resolve(reply.result);
   });
   chrome.stdio[3].write(JSON.stringify({id,method,params,sessionId})+'\0');
  });
 }
 async function evaluate(expression){
  const value=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
  if(value.exceptionDetails)throw Error('Staging DOM check failed');
  return value.result.value;
 }
 try{
  // The first command includes cold Chrome startup on the shared runner.
  const {targetId}=await send('Target.createTarget',{url:'about:blank'},60000);
  sessionId=(await send('Target.attachToTarget',{targetId,flatten:true})).sessionId;
  await send('Network.setCookies',{cookies:[...cookies].filter(([,v])=>v).map(([name,value])=>({name,value,url:origin,path:'/'}))});
  const pages=[
   ['home',origin+'/home','.city-dash .city-ring'],
   ['leads',origin+'/leads','.lead-grid tbody tr'],
   ['clients',origin+'/clients','.client-grid tbody tr'],
   ['todo',origin+'/to-do','.todo-lanes>section:first-child .invoice-card'],
   ['monthly',origin+'/monthly','.city-financial button.button-green'],
   ['renewals',origin+'/renewals','.city-financial button.button-green'],
   ['remaining',origin+'/remaining','.city-financial input[type=checkbox]'],
   ['vat',origin+'/vat-lookup','section[aria-label*=εισαγωγή]'],
   ['ideas',origin+'/ideas','.city-work .work-lanes'],
   ['installments',origin+'/clients/'+clientId+'?view=projects','.city-financial-agreement table .installment-actions'],
   ['year',origin+'/year','.client-ledger'],
   ['client',origin+'/clients/'+clientId,'.city-client-screen .city-tabs'],
   ['bank',origin+'/bank-transfers','.city-financial .mobile-rows'],
   ['board',origin+'/board','.work-lanes .work-card'],
   ['invoices',origin+'/invoices','.city-sync-panel'],
   ['team',origin+'/settings','button[data-section="team"]'],
   ['join',origin+'/join','.city-auth-card'],
   ['payment',payment,'.amount-panel'],
   ['agreements',origin+'/projects','.city-financial > .city-client-actions > button'],
   ['proposals',origin+'/proposals','.offer-workspace button'],
   ['offer',offer,'.offer-details input[name=confirm]']
  ];
  // Each full page load fetches a fresh session. Respect the 10 requests/minute
  // auth limit when exercising the whole workspace with the same signed-in user.
  let visits=0;
  for(const [name,url,selector] of pages){
   if(visits===10&&!['offer','payment'].includes(name)){
     await send('Page.navigate',{url:'about:blank'});
     await delay(61000);
     visits=0;
   }
   if(!['offer','payment'].includes(name))visits++;
   await send('Page.navigate',{url});
   let ready=false;
   for(let i=0;i<80;i++){
    await delay(200);
    try{ready=await evaluate('!!document.querySelector('+JSON.stringify(selector)+')')}catch{continue}
    if(ready)break;
   }
   assert.ok(ready,name+' did not render');
   if(name==='leads'){
     assert.ok(await evaluate(`[...document.querySelectorAll('.lead-grid tbody tr')].every(row=>{
       const links=row.querySelectorAll('a.lead-add-contact');
       return links.length===1 && links[0].textContent.trim()==='Προσθήκη επαφής'
         && links[0].pathname.endsWith('/contact.vcf');
     })`),'One contact link per lead');
   }
   const editor=name==='clients'||name==='leads';
   if(editor){
     await evaluate("document.querySelector('[data-new-record]').click()");
     for(let i=0;i<30;i++){
       if(await evaluate("!!document.querySelector('dialog.city-editor:modal')"))break;
       await delay(100);
     }
     assert.ok(await evaluate("!!document.querySelector('dialog.city-editor:modal input')"),name+' editor');
   }
   if(name==='todo')assert.ok(await evaluate("!!document.querySelector('.invoice-card a[href=\"https://mydata.aade.gr/timologio/Account/LoginFC\"]')"));
   const entry=name==='proposals'||name==='agreements';
   if(entry){
     await evaluate('document.querySelector('+JSON.stringify(selector)+').click()');
     for(let i=0;i<30;i++){
       if(await evaluate("!!document.querySelector('dialog.city-entry:modal')"))break;
       await delay(100);
     }
     assert.ok(await evaluate("document.querySelectorAll('dialog.city-entry:modal .entry-steps li').length===3"),name+' wizard');
   }
   if(name==='installments')await evaluate("document.querySelector('.installment-actions').open=true");
   if(name==='monthly'||name==='renewals'){
     await evaluate("document.querySelector('.city-financial button.button-green').click()");
     await delay(150);
     assert.ok(await evaluate("!!document.querySelector('.city-financial form input[name=title]')"));
   }
   if(name==='invoices'){
     assert.ok(await evaluate("document.querySelector('.mydata-views button[aria-pressed=true]').textContent.startsWith('Έσοδα')"));
     await evaluate("document.querySelector('.mydata-views button:nth-child(2)').click()");
     await delay(120);
     assert.ok(await evaluate("!!document.querySelector('.mydata-supplier input') && !document.querySelector('#invoice-client-search')"));
     await evaluate("document.querySelector('.mydata-views button').click()");
     await delay(120);
     assert.ok(await evaluate("!!document.querySelector('#invoice-client-search')"));
     await evaluate("document.querySelector('.city-sync-panel').open=true");
   }
   if(name==='team'){
     await evaluate("document.querySelector('button[data-section=team]').click()");
     for(let i=0;i<60;i++){
       if(await evaluate("!!document.querySelector('.city-team-box form')"))break;
       await delay(150);
     }
     assert.ok(await evaluate("!!document.querySelector('.city-team-box form')"),'Team panel unavailable');
   }
   if(name==='home'){
     await evaluate("document.querySelector('.city-alert-trigger').click()");
     assert.ok(await evaluate("!!document.querySelector('.city-alert-panel[open]')"));
   }
   for(const width of [360,390,768,1024,1440]){
    await send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false});
    const result=await evaluate("(async()=>{await document.fonts.ready;await new Promise(r=>setTimeout(r,90));return [innerWidth,document.documentElement.scrollWidth,document.querySelectorAll('.city-dash .city-kpi').length]})()");
    assert.equal(result[0],width);
    if(width<=1024) assert.ok(await evaluate("[...document.querySelectorAll('input:not([type=hidden],[type=radio],[type=checkbox],[type=range],[type=color]),select,textarea')].every(e=>!e.getClientRects().length || parseFloat(getComputedStyle(e).fontSize)>=16)"),name+' mobile field size '+width);
    assert.ok(result[1]<=width+1,name+' overflow at '+width+'px, rendered '+result[1]+'px');
    if(editor) assert.ok(await evaluate("((d)=>d.scrollWidth<=d.clientWidth+1)(document.querySelector('dialog.city-editor'))"),name+' editor overflow '+width);
    if(editor||name==='bank'||name==='year'||name==='todo'||name==='installments'){
      assert.ok(await evaluate("[...document.querySelectorAll('.canvas tbody tr:not(.editor-row),.client-ledger,.invoice-card')].every(d=>d.scrollWidth<=d.clientWidth+1 && d.getBoundingClientRect().right<=innerWidth+1)"),name+' card overflow '+width);
    }
    if(entry) assert.ok(await evaluate("((d)=>d.scrollWidth<=d.clientWidth+1)(document.querySelector('dialog.city-entry .entry-body'))"),name+' popup overflow '+width);
    if(name==='offer'){
      assert.ok(await evaluate("document.querySelector('.offer-confirm input').getBoundingClientRect().width===22"));
      assert.ok(await evaluate("document.querySelector('.offer-details dt').getBoundingClientRect().right<=document.querySelector('.offer-details dd').getBoundingClientRect().left"));
    }
    if(name==='home'){
      assert.equal(result[2],4);
      assert.equal(await evaluate("document.querySelector('.city-kpis .city-kpi:last-child span').textContent"),'Revenue');
      const columns=await evaluate("new Set([...document.querySelectorAll('.city-kpis .city-kpi')].map(e=>e.offsetLeft)).size");
      assert.equal(columns,width<=850?2:4,'Dashboard columns at '+width+'px');
      assert.ok(await evaluate("((d)=>d.scrollWidth<=d.clientWidth+1)(document.querySelector('.city-alert-panel'))"));
    }
   }
   if(name==='home'||name==='installments'){
     const trigger=name==='home'?'.city-alert-panel [data-device-setup]':'[data-delete-record=agreement]';
     await evaluate('document.querySelector('+JSON.stringify(trigger)+').click()');
     for(let i=0;i<30;i++){
       if(await evaluate("!!document.querySelector('dialog.city-editor:modal')"))break;
       await delay(100);
     }
     if(name==='home'){
       assert.ok(await evaluate("!!document.querySelector('dialog.city-editor:modal .city-device')"),'Missing notification setup');
       assert.ok(await evaluate("!document.querySelector('dialog.city-editor:modal .city-device details')"),'Show only guidance for this device');
     }else{
       assert.ok(await evaluate("!!document.querySelector('dialog.city-editor:modal textarea[required]')"));
       assert.ok(await evaluate("document.querySelector('dialog.city-editor:modal button[type=submit]').disabled"),'Deletion without a reason');
     }
     await send('Emulation.setDeviceMetricsOverride',{width:360,height:800,deviceScaleFactor:1,mobile:false});
     await delay(120);
     assert.ok(await evaluate("((d)=>d.scrollWidth<=d.clientWidth+1)(document.querySelector('dialog.city-editor:modal'))"),name+' mobile dialog overflow');
     await evaluate("document.querySelector('dialog.city-editor:modal header button').click()");
   }
   if(entry){
     await evaluate("document.querySelector('dialog.city-entry .entry-heading button').click()");
     await delay(120);
     assert.ok(await evaluate("!document.querySelector('dialog.city-entry[open]')"));
   }
   console.log('PASS Chrome layout',name,'360/390/768/1024/1440');
  }
 }finally{
  const exit=once(chrome,'exit');
  chrome.kill();
  await Promise.race([exit,delay(2000)]);
  await rm(profile,{recursive:true,force:true,maxRetries:3});
 }
}

import assert from 'node:assert/strict';
import test from 'node:test';
import { financialEmail, agreementInput, agreementTotals, installmentPlan, ratedTotals } from '../lib/city-financial-fields.ts';

test('one recipient per email, no lists or extra headers',()=>{
  assert.equal(financialEmail('  sales+crm@example.test  '),'sales+crm@example.test');
  assert.equal(financialEmail(''),null);
  for(const invalid of ['',null,'broken','a@b.test,c@d.test','a@b.test;b','a@b.test\r\nBcc: other@c.test','<one@example.test>'])
    assert.throws(()=>financialEmail(invalid,true),/email/);
});

const row = (value,basis='percent',other={}) => ({label:value,basis,value,...other});

test('project installments use exact minor units and deterministic rounding',()=>{
  const plan=installmentPlan(300000n,[row('40'),row('30'),row('30')]);
  assert.deepEqual(plan.map(entry=>entry.amountCents),['120000','90000','90000']);
  const small=installmentPlan(100n,[row('33.33'),row('33.33'),row('33.34')]);
  assert.deepEqual(small.map(entry=>entry.amountCents),['33','33','34']);
  const mixed=installmentPlan(1050n,[row('25'),row('7.87','fixed')]);
  assert.deepEqual(mixed.map(entry=>entry.amountCents),['263','787']);
  assert.throws(()=>installmentPlan(300000n,[row('40'),row('30'),row('29.99')]),/άθροισμα/);
  assert.throws(()=>installmentPlan(1n,[row('50'),row('50')]),/ένα λεπτό/);
});

test('a scheduled installment can be activated by its due date',()=>{
  assert.equal(installmentPlan(100n,[], '2026-12-15')[0].dueOn,'2026-12-15');
  const scheduled=installmentPlan(100n,[row('50'),row('50','percent',{activateOn:'2026-12-14',dueOn:'2026-12-15'})]);
  assert.equal(scheduled[1].activateOn,'2026-12-14');
  assert.throws(()=>installmentPlan(100n,[row('50'),row('50','percent',{activateOn:'2026-12-16',dueOn:'2026-12-15'})]),/λήξη/);
});

test('VAT inclusion and exclusion yield the same payable when values agree',()=>{
  const expected={netCents:'10000',vatCents:'2400',totalCents:'12400'};
  assert.deepEqual(agreementTotals('124','24',true),expected);
  assert.deepEqual(agreementTotals('100','24',false),expected);
  assert.throws(()=>agreementTotals('10','24',true),/ΦΠΑ/);
});

import {campaignBreakdown, reminderOffsets, subscriptionInput} from '../lib/city-recurring-fields.ts';

test('services use percentage VAT only and reconcile campaigns against the net amount',()=>{
  const base={
    id:'0c7220dc-ad30-4771-80d2-8d35a2c72d19',clientId:'0c7220dc-ad30-4771-80d2-8d35a2c72d20',
    kind:'hosting',title:'Hosting',currency:'EUR',startsOn:'2026-07-29',expiresOn:'2027-07-28',
    nextDueOn:'2027-07-28',months:12,amount:'1',vatRate:'24',vatIncluded:false,
  };
  const amounts=patch=>{
    const {totalCents,vatCents}=subscriptionInput({...base,...patch});
    return [totalCents,vatCents];
  };
  assert.deepEqual(amounts({}),['124','24']);
  assert.deepEqual(amounts({kind:'domain',amount:'1,24',vatIncluded:true}),['124','24']);
  assert.deepEqual(amounts({amount:'1,00',vatRate:'13,5'}),['114','14']);
  assert.deepEqual(amounts({vatRate:'0'}),['100','0']);
  for (const vatRate of [undefined,'','-1','101','0.001','24%']) assert.throws(()=>amounts({vatRate}),/ΦΠΑ/);
  for (const override of [{vat:'1'},{manualVat:'1'},{total:'1'},{vatIncluded:'false'}])
    assert.throws(()=>amounts(override),/ποσοστό/);
  const campaign={kind:'recurring',campaign:'on',managementFee:'75',adBudget:'25',amount:'100'};
  assert.deepEqual(amounts(campaign),['12400','2400']);
  assert.throws(()=>amounts({...campaign,adBudget:'25.01'}),/καμπάνιας/);
});

test('campaign breakdown reconciles fee, retainer, media, extras and VAT to the cent',()=>{
 const campaign={managementFee:'199.99',retainer:'50',adBudget:'600',extras:'0.01',currency:'EUR'};
 const description=campaignBreakdown(campaign,105400n,20400n);
 assert.match(description,/199[.,]99 EUR/);
 assert.equal(description.split(' · ').length,4);
 assert.throws(()=>campaignBreakdown(campaign,105401n,20400n));
 assert.throws(()=>campaignBreakdown({...campaign,extras:'-0.01'},105398n,20400n));
});
test('reminder offsets sort and deduplicate, including due date',()=>{
 assert.deepEqual(reminderOffsets('0,5,3,10,5'),[10,5,3,0]);
 for(const value of ['2.5','-1','abc','91','0,1,2,3,4,5,6,7,8,9,10'])assert.throws(()=>reminderOffsets(value));
});

import { calculatePlan,initialPrice,line,priceTotals } from '../lib/city-agreement-pricing.ts';
import { choices,pricing } from '../lib/city-offer-options.ts';

test('agreement VAT is shared with offers and checked in both entry modes',()=>{
  const net=ratedTotals('432,5','24',false);
  assert.deepEqual(net,{netCents:'43250',vatCents:'10380',totalCents:'53630',vatRateBps:2400});
  assert.deepEqual(ratedTotals('536.30','24',true),net);
  assert.equal(ratedTotals('432.50','24',true).vatCents,'8371');
  assert.equal(priceTotals({...initialPrice(null),amount:'2.132,50'}).totalCents,'264430');
  assert.equal(ratedTotals('0.05','10',false).vatCents,'1');
  for(const rate of ['0','6','13','24','7,50','100']){
    const offer=pricing([{amount:'2132.5'}],rate);
    assert.equal(ratedTotals('2132,50',rate,false).totalCents,String(offer.total));
  }
  for(const rate of ['','-1','101','0.005','24%'])assert.throws(()=>ratedTotals('432,50',rate,false));
  const raw={clientId:'0f5dd310-34cd-4bb3-9bc5-b81df5037895',title:'Project',currency:'EUR',amount:'432.50',
    agreedOn:'2026-12-22',vatRate:'24',vatIncluded:false,installments:[]};
  const verified=agreementInput(raw);
  assert.equal(verified.vatRateBps,2400);
  assert.equal(verified.draftPlan[0].amountCents,'53630');
  assert.throws(()=>agreementInput({...raw,vat:'0'}));
  const saved=initialPrice({net_cents:'43250',vat_cents:'10380',vat_included:false,currency:'EUR'});
  assert.equal(saved.manualVat,'103.80');
  assert.equal(priceTotals(saved).totalCents,'53630');
  assert.equal(initialPrice({vat_rate_bps:2000,net_cents:'400',currency:'EUR',vat_included:false}).rate,'20');
  assert.equal(initialPrice({vat_rate_bps:0,net_cents:'400',currency:'EUR',vat_included:false}).rate,'0');
});

test('manual agreements split gross totals and never lose a cent',()=>{
  const stages=[line(0),line(1),line(2)];
  const split=(total,kind,rows,balance=false)=>calculatePlan(total,{kind,rows,balance},'').map(r=>r.amountCents);
  assert.deepEqual(split(10001n,'equal',stages),['3334','3334','3333']);
  assert.deepEqual(split(213250n,'custom',[{...stages[0],value:'432,50'},stages[1]],true),['43250','170000']);
  const mixed=[{...line(0),basis:'percent',value:'25'},{...line(1),value:'20'},line(2)];
  assert.deepEqual(split(10002n,'custom',mixed,true),['2501','2000','5501']);
  assert.throws(()=>split(213250n,'custom',[{...stages[0],value:'2132.50'},stages[1]],true));
  assert.throws(()=>split(1n,'equal',stages));
  for (const total of [49999n,50000n,150000n,300000n,500000n,500001n]) {
    for(const plan of choices(total)){
      assert.deepEqual(split(total,'preset',plan),plan.map(r=>r.amountCents));
    }
  }
});

import { renewalSlots } from '../lib/city-renewal-calendar.ts';
import { mirrorRenewals } from '../lib/city-renewal-google.ts';
import { agendaPushes } from '../lib/city-agenda-push.ts';

const service = {
  id:'service-a', version:1, client_id:'customer', kind:'hosting', domain:'example.test',
  title:'Private hosting plan', next_due_on:'2027-07-28', expires_on:'2027-07-28',
  reminder_days:[30,15,7,3,1,0,1],
};

test('renewals project all-day slots, including one expiry with or without a zero offset',()=>{
  const slots=renewalSlots(service);
  assert.deepEqual(slots.map(s=>[s.day,s.title]),[
    ['2027-07-28','Ανανέωση Hosting example.test'],
    ['2027-06-28','Σε 30 μέρες Hosting example.test'],
    ['2027-07-13','Σε 15 μέρες Hosting example.test'],
    ['2027-07-21','Σε 7 μέρες Hosting example.test'],
    ['2027-07-25','Σε 3 μέρες Hosting example.test'],
    ['2027-07-27','Σε 1 μέρα Hosting example.test'],
  ]);
  assert.equal(agendaPushes(slots,Date.parse('2027-07-28T07:00Z'))[0].facts.eventCount,'1');
  const separate=renewalSlots({...service,kind:'domain',next_due_on:'2028-03-01',expires_on:'2028-03-10',reminder_days:[1]});
  assert.deepEqual(separate.map(s=>[s.day,s.title]),[
    ['2028-03-10','Ανανέωση Domain example.test'],
    ['2028-03-01','Πληρωμή Domain example.test'],
    ['2028-02-29','Σε 1 μέρα πληρωμή Domain example.test'],
  ]);
  const fallback=renewalSlots({...service,domain:' ',title:'Test',reminder_days:[7]});
  assert.equal(fallback[0].title,'Ανανέωση Hosting Test');
  assert.equal(fallback.length,2);
});

test('scoped Google renewal mirror is retry-safe across imports, pauses, renewal, and deletion',async t=>{
  const access={base:'https://calendar.test/events',headers:{}};
  const source={today:'2027-06-30',services:[service],retired:[]};
  const events=new Map(),writes=[];
  let failList=false, failWrite=true, loseResponse=false;
  t.mock.method(globalThis,'fetch',async (path,options)=>{
    const url=new URL(path);
    assert.equal(url.origin,'https://calendar.test');
    const id=url.pathname.split('/')[2],method=options.method;
    if(method==='GET' && !id){
      assert.match(url.searchParams.get('privateExtendedProperty'),/^cityRenewals=[a-f0-9]{64}$/);
      assert.equal(url.searchParams.get('timeMin'),'2027-06-30T00:00:00.000+03:00');
      if(!url.searchParams.has('pageToken'))return Response.json({items:[],nextPageToken:'next'});
      if(failList)return new Response(null,{status:503});
      return Response.json({items:[...events.values()]});
    }
    if(method==='GET')return Response.json(events.get(id));
    assert.equal(url.searchParams.get('sendUpdates'),'none');
    writes.push(method);
    if(method==='POST'){
      if(failWrite){failWrite=false;return new Response(null,{status:429})}
      const event=JSON.parse(options.body);
      assert.match(event.id,/^[a-f0-9]{64}$/);
      if(events.has(event.id))return new Response(null,{status:409});
      assert.ok(!('attendees' in event));
      assert.ok(!options.body.includes('Private hosting plan'));
      assert.equal(Date.parse(event.end.date)-Date.parse(event.start.date),86400000);
      assert.equal(event.transparency,'transparent');
      events.set(event.id,{...event,etag:'v1'});
      if(loseResponse){loseResponse=false;throw Error('response lost')}
      return Response.json(event);
    }
    assert.equal(options.headers['If-Match'],'v1');
    assert.ok(events.has(id));
    if(method==='DELETE')events.delete(id);
    else {assert.equal(method,'PATCH');Object.assign(events.get(id),JSON.parse(options.body))}
    return new Response(null,{status:204});
  });
  const sync=(data=source,org='org')=>mirrorRenewals(access,org,data);
  assert.equal(await sync(),false);
  loseResponse=true;
  await assert.rejects(sync(),/response lost/);
  assert.ok(await sync());
  assert.equal(events.size,5); // no reminder in the past
  const expiry=[...events.values()].find(e=>e.start.date==='2027-07-28');
  assert.equal(expiry.summary,'Ανανέωση Hosting example.test');
  writes.length=0;
  assert.ok(await sync());
  assert.deepEqual(writes,[]);
  expiry.summary='Moved';
  assert.ok(await sync());
  assert.deepEqual(writes,['PATCH']);
  assert.equal(expiry.summary,'Ανανέωση Hosting example.test');
  // Another tenant and a copied calendar event must not be touched.
  await sync(source,'other');
  events.set('foreign',{...expiry,id:'foreign'});
  failList=true;
  const paused={...source,services:[],retired:[{id:service.id,version:2}]};
  await assert.rejects(sync(paused));
  assert.equal(events.size,11);
  failList=false;
  assert.ok(await sync(paused));
  assert.equal(events.size,6);
  assert.ok(events.has('foreign'));
  await sync({...source,services:[{...service,version:3}]});
  assert.equal(events.size,11);
  const extended={...service,version:4,next_due_on:'2028-07-28',expires_on:'2028-07-28'};
  await sync({...source,services:[extended]});
  assert.equal(events.size,12);
  assert.ok([...events.values()].some(e=>e.start.date==='2028-07-28'));
  // An old job may not remove a newer version.
  await sync(paused);
  assert.equal(events.size,12);
  await sync({...paused,retired:[{id:service.id,version:null}]});
  assert.equal(events.size,6);
});

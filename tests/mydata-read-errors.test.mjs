import assert from 'node:assert/strict';
import { MydataReadError,categorizeHttpStatus,safeMydataError } from '../lib/mydata-read-errors.ts';

for (const [status, code] of [[400,'AADE_REQUEST_REJECTED'],[401,'AADE_AUTH_REJECTED'],[403,'AADE_AUTH_REJECTED'],[429,'AADE_RATE_LIMITED'],[500,'AADE_SERVICE_UNAVAILABLE'],[503,'AADE_SERVICE_UNAVAILABLE']]) {
  const safe=safeMydataError(categorizeHttpStatus(status));
  assert.equal(safe.code,code);
  assert.equal(safe.aadeHttpStatus,status);
  assert.ok(!JSON.stringify(safe).includes('secret'));
}
assert.equal(safeMydataError(new MydataReadError('AADE_TIMEOUT')).httpStatus,504);
assert.equal(safeMydataError(new MydataReadError('AADE_NETWORK_UNAVAILABLE')).code,'AADE_NETWORK_UNAVAILABLE');
assert.equal(safeMydataError(new MydataReadError('CITY_CREDENTIALS_UNREADABLE')).httpStatus,503);
const hidden='MYDATA_SUBSCRIPTION_KEY=sample-actual-secret-not-safe';
const result=safeMydataError(new Error(hidden));
assert.equal(result.code,'CITY_PREVIEW_ERROR');
assert.ok(!JSON.stringify(result).includes(hidden));
assert.ok(!JSON.stringify(result).includes('MYDATA_SUBSCRIPTION_KEY'));
console.log('PASS: myDATA 400/401/403/429/5xx mapping, timeout, network, encrypted keys and redaction');

// In-memory clock. No network traffic or real sleeping for concurrency and TTL tests.
const {createMydataQueue,retryDelay} = await import('../lib/mydata-read-queue.ts');
let now = Date.parse('2026-12-23T12:00:00Z');
const queue = createMydataQueue(()=>now, async ms=>{ now += ms; });
assert.equal(retryDelay('72',now),72000);
assert.equal(retryDelay('Wed, 23 Dec 2026 12:03:00 GMT',now),180000);
assert.equal(retryDelay(null,now),300000);
assert.equal(retryDelay('bad',now),300000);
const request = {organization:'a',user:'fixture',key:'fixture',url:'sent',deadline:Infinity,firstPage:true};
const hits = [];
let reading = false;
async function load() {
  assert.equal(reading,false);
  reading = true;
  hits.push(now);
  await Promise.resolve();
  reading = false;
  return {invoices:[{mark:'1'}],continuation:null};
}
const [a,b] = await Promise.all([queue(request,load),queue(request,load),queue({...request,url:'received'},load)]);
assert.equal(hits.length,2);
assert.equal(hits[1]-hits[0],1000);
a.invoices[0].mark = 'changed';
assert.equal(b.invoices[0].mark,'1');
assert.equal((await queue(request,load)).invoices[0].mark,'1');
assert.equal(hits.length,2);
await assert.rejects(queue({...request,url:'late',deadline:now+50},load),{code:'AADE_TIMEOUT'});
assert.equal(hits.length,2);
await queue({...request,organization:'b'},load);
await queue({...request,user:'other'},load);
assert.equal(hits.length,4);
now += 121000;
await queue(request,load);
assert.equal(hits.length,5);
const paginated = {...request,url:'large'};
for (let i=0;i<2;i++) await queue(paginated,async()=>({...await load(),continuation:{nextRowKey:'2'}}));
assert.equal(hits.length,7);
await assert.rejects(queue({...request,url:'blocked'},async limit=>{
  limit('90');
  throw categorizeHttpStatus(429);
}),{code:'AADE_RATE_LIMITED'});
now += 89999;
await assert.rejects(queue({...request,url:'other'},load),{code:'AADE_RATE_LIMITED'});
await queue({...request,key:'another-key',url:'other'},load);
assert.equal(hits.length,8);
now++;
await queue({...request,url:'other'},load);
assert.equal(hits.length,9);
console.log('PASS myDATA pacing, coalescing, tenant scope, page isolation, deadline and cooldown');

import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';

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
await call('/api/auth/sign-in/email',{body:{email,password}});
await call('/api/city/financial',{status:403});
const enrollment = await (await call('/api/auth/two-factor/enable',{body:{password,method:'totp',issuer:'ILUMA CITY'}})).json();
assert.equal(enrollment.method,'totp');
await call('/api/auth/two-factor/verify-totp',{body:{code:authenticatorCode(enrollment.totpURI),trustDevice:false}});

const today = new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Athens'}).format(new Date());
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
assert.equal(first.email_status,'queued');
assert.equal(second.request_id,null);

const receipt = await (await call('/api/city/financial',{key:randomUUID(),body:{
  action:'collect',clientId,currency:'EUR',method:'bank_transfer',receivedOn:today,receivableId:first.id,amount:'100'
}})).json();
const receiptPdf = await call('/api/city/financial/documents/'+receipt.result.documentId);
assert.equal(Buffer.from(await receiptPdf.arrayBuffer()).subarray(0,5).toString(),'%PDF-');
view = await getWorkspace();
const balance = view.receivables.find(row=>row.id===first.id);
assert.equal(BigInt(balance.amount_cents)-BigInt(balance.paid_cents),30000n);
console.log('PASS staging login, 2FA, installment activation, queued email, partial collection and receipt download');

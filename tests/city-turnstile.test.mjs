import test from 'node:test';
import assert from 'node:assert/strict';
import {requiresTurnstile, verifyTurnstile} from '../lib/city-turnstile.ts';

const origin='https://city.iluma.gr';
const success={success:true,hostname:'city.iluma.gr',action:'city_login'};
test('only loopback without configured credentials skips Turnstile', async()=>{
  assert.equal(requiresTurnstile('http://127.0.0.1:3316'),false);
  assert.equal(requiresTurnstile('http://localhost:3000','mock'),true);
  assert.equal(requiresTurnstile(origin),true);
  assert.equal(await verifyTurnstile(origin,undefined,'sample','city_login'),false);
  for (const token of [null,'',' ','a'.repeat(2049)]){
    let called=false;
    assert.equal(await verifyTurnstile(origin,'fixture',token,'city_login',()=>{called=true}),false);
    assert.equal(called,false);
  }
});
test('bind verified single-use tokens to the exact CITY host and login action',async()=>{
  let calls=0;
  const verify=async(data,status=200)=>verifyTurnstile(origin,'fixture','sample','city_login',async(url,params)=>{
    calls++;
    assert.equal(url,'https://challenges.cloudflare.com/turnstile/v0/siteverify');
    assert.equal(params.method,'POST');
    assert.equal(params.redirect,'error');
    assert.equal(params.cache,'no-store');
    assert.equal(params.body.get('secret'),'fixture');
    assert.equal(params.body.get('response'),'sample');
    return Response.json(data,{status});
  });
  assert.equal(await verify(success),true);
  for(const data of [{},null,{...success,success:'true'},{...success,hostname:'other.iluma.gr'},
    {...success,action:'other'},{success:false,'error-codes':['timeout-or-duplicate']}]){
    assert.equal(await verify(data),false);
  }
  assert.equal(await verify(success,503),false);
  assert.equal(calls,8);
  assert.equal(await verifyTurnstile(origin,'fixture','sample','city_login',async()=>{throw Error('offline')}),false);
});

test('entry and password tokens are separate and only accepted for the configured hostname', async () => {
  for (const action of ['city_entry','city_login']) {
    const verify = (data) => verifyTurnstile(origin,'fixture','sample',action,async () => Response.json(data));
    assert.equal(await verify({...success,action}),true);
    assert.equal(await verify({...success,action:action==='city_entry'?'city_login':'city_entry'}),false);
    assert.equal(await verify({...success,action,hostname:'different.example'}),false);
    assert.equal(await verify({...success,action,success:false}),false);
    assert.equal(await verifyTurnstile(origin,'fixture',null,action),false);
    assert.equal(await verifyTurnstile(origin,undefined,'sample',action),false);
    assert.equal(await verifyTurnstile('http://127.0.0.1:3316',undefined,null,action),true);
  }
});

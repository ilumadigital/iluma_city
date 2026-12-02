import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { normalizeVat, canImportRegistry } from '../lib/city-vat-fields.ts';

const hooks = registerHooks({ resolve(specifier, context, next) {
  return next(specifier === 'server-only' ? 'data:text/javascript,export%20{}' : specifier, context);
}});
const { checkVies, checkGemi, gemiKeyFor } = await import('../lib/city-vat-providers.ts');
hooks.deregister();
const identity = { country: 'EL', vat: '012340000' };
assert.deepEqual(normalizeVat('GR', 'EL 012340000'), identity);
assert.equal(normalizeVat('EL', '12340000'), null);
assert.equal(canImportRegistry({ source: 'vies', identity, result: { status: 'invalid' } }), false);
const org = '11111111-1111-4111-8111-111111111111';
process.env.CITY_GEMI_ORGANIZATION_ID = org;
process.env.CITY_GEMI_API_KEY = 'api-docs-key';
assert.equal(gemiKeyFor(org), null);
const key = 'fixture-gemi-key';
process.env.CITY_GEMI_API_KEY = key;
assert.equal(gemiKeyFor(org), key);
assert.equal(gemiKeyFor('22222222-2222-4222-8222-222222222222'), null);
const original = globalThis.fetch;
const hq = { afm: identity.vat, arGemi: '001234567890', isBranch: false };
const detail = { ...hq, coNameEl: 'Δοκιμή', coTitlesEl: ['Τίτλος'], street: 'Δείγμα', streetNumber: '8', city: 'Αθήνα',
  zipCode: '00000', email: 'test@example.test', incorporationDate:'2020-04-03', legalType:{descr:'ΙΚΕ'},
  status:{descr:'Ενεργή'}, activities:[{type:'Κύρια',activity:{id:'12.34',descr:'Δοκιμή ΚΑΔ'}}], privateContact:'fixture-private' };
let requests = [];
function gemi(list, company, status = 200) {
  requests = [];
  globalThis.fetch = async (url, init) => {
    const request = new URL(url);
    requests.push(request.pathname);
    assert.equal(request.origin, 'https://opendata-api.businessportal.gr');
    assert.equal(init.method, 'GET');
    assert.equal(init.redirect, 'error');
    assert.equal(init.cache, 'no-store');
    assert.equal(init.headers.api_key, key);
    if (request.pathname === '/api/opendata/v1/companies') {
      assert.equal(request.searchParams.get('afm'), identity.vat);
      return Response.json(list, { status });
    }
    assert.ok(request.pathname.endsWith('/' + hq.arGemi));
    return Response.json(company);
  };
}
try {
  gemi({searchResults:[{...hq,isBranch:true,arGemi:'002222222222'},hq]}, detail);
  const found = await checkGemi(identity,key);
  assert.equal(found.status,'found');
  assert.equal(found.registration,hq.arGemi);
  assert.equal(found.address,'Δείγμα 8, 00000 Αθήνα');
  assert.equal(found.incorporatedAt,detail.incorporationDate);
  assert.equal(found.registeredActivity,'12.34 · Δοκιμή ΚΑΔ');
  assert.ok(!JSON.stringify(found).includes('fixture-private'));
  assert.equal(requests.length,2);
  gemi({searchResults:[]}, null);
  assert.deepEqual(await checkGemi(identity,key), {status:'not_found'});
  gemi({}, null, 503);
  assert.deepEqual(await checkGemi(identity,key), {status:'unavailable'});
  gemi({searchResults:[hq,{...hq,arGemi:'002222222222'}]}, null);
  assert.deepEqual(await checkGemi(identity,key), {status:'needs_review'});
  gemi({searchResults:[hq]}, {...detail,afm:'012349999'});
  assert.deepEqual(await checkGemi(identity,key), {status:'needs_review'});

  const verified = {countryCode:'EL',vatNumber:identity.vat,valid:true,name:'Δοκιμή',address:'—'};
  const vies = record => {
    globalThis.fetch = async (url, init) => {
      assert.equal(url,'https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number');
      assert.equal(init.method,'POST');
      assert.deepEqual(JSON.parse(init.body),{countryCode:'EL',vatNumber:identity.vat});
      return Response.json(record);
    };
  };
  vies(verified);
  assert.equal((await checkVies(identity)).status,'valid');
  vies({...verified,valid:false});
  assert.equal((await checkVies(identity)).status,'invalid');
  vies({...verified,valid:false,actionSucceed:false,errorWrappers:[{error:'MS_UNAVAILABLE'}]});
  assert.equal((await checkVies(identity)).status,'unavailable');
} finally { globalThis.fetch = original; }
console.log('PASS: Business Portal search and exact registry lookup, VIES and approval eligibility');

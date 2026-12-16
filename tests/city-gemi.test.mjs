import assert from 'node:assert/strict';
import { selectCompany, mapGemiCompany } from '../lib/city-gemi-fields.ts';
import { canImportRegistry } from '../lib/city-vat-fields.ts';
import { encryptIntegrationCredentials,decryptIntegrationCredentials } from '../lib/city-settings-crypto.ts';

const identity={country:'EL',vat:'012340000'};
const company={afm:identity.vat,arGemi:123456789,coNameEl:'Συνθετική εταιρεία',isBranch:false,
  city:'Αθήνα',street:'Δοκιμής',streetNumber:'10',zipCode:'12345',coTitlesEl:['Δοκιμή'],
  legalType:{descr:'ΙΚΕ'},status:{descr:'Ενεργή'},activities:[{type:'Κύρια',activity:{id:'62.01',descr:'Δοκιμή'}}],
  persons:[{personName:'Not stored'}]};
const expected='000123456789';
assert.deepEqual(selectCompany({searchResults:[company]},identity.vat),{registration:expected});
assert.deepEqual(selectCompany({searchResults:[]},identity.vat),{status:'not_found'});
assert.deepEqual(selectCompany({},identity.vat),{status:'needs_review'});
assert.deepEqual(selectCompany({searchResults:[company,{...company,arGemi:222}]},identity.vat),{status:'needs_review'});
assert.deepEqual(selectCompany({searchResults:[{...company,isBranch:true}]},identity.vat),{status:'needs_review'});
assert.deepEqual(selectCompany({searchMetadata:{totalCount:11},searchResults:[company]},identity.vat),{status:'needs_review'});
const result=mapGemiCompany(company,identity.vat,expected);
assert.equal(result.status,'found');
assert.equal(result.verification,'official_api');
assert.equal(result.address,'Δοκιμής 10, 12345 Αθήνα');
assert.equal(result.registration,expected);
assert.equal(result.registeredActivity,'62.01 – Δοκιμή');
assert.equal('persons' in result,false);
assert.equal(canImportRegistry({source:'gemi',identity,result}),true);
assert.equal(canImportRegistry({source:'gemi',identity,result:{status:'found'} }),false);
assert.equal(mapGemiCompany({...company,afm:'012349999'},identity.vat,expected).status,'needs_review');
assert.equal(mapGemiCompany({...company,arGemi:222},identity.vat,expected).status,'needs_review');
assert.equal(mapGemiCompany({...company,isBranch:true},identity.vat,expected).status,'needs_review');
process.env.CITY_SETTINGS_ENCRYPTION_KEY='9'.repeat(64);
const org='11111111-1111-4111-8111-111111111111';
const payload={apiKey:'synthetic-fixture-not-a-real-key'};
const cipher=encryptIntegrationCredentials(org,'gemi',payload);
assert.ok(!cipher.includes(payload.apiKey));
assert.deepEqual(decryptIntegrationCredentials(org,'gemi',cipher),payload);
assert.throws(()=>decryptIntegrationCredentials(org,'mydata',cipher));
assert.throws(()=>decryptIntegrationCredentials('22222222-2222-4222-8222-222222222222','gemi',cipher));
console.log('PASS: GEMI fixtures, identity checks, ambiguity, minimal data and credential isolation');

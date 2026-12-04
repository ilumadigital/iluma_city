import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { readGemiProfile } from '../lib/city-gemi-publicity.ts';
import { normalizeVat, canImportRegistry } from '../lib/city-vat-fields.ts';

const hooks = registerHooks({ resolve(specifier, context, next) {
  return next(specifier === 'server-only' ? 'data:text/javascript,export%20{}' : specifier, context);
}});
const { checkVies } = await import('../lib/city-vat-providers.ts');
hooks.deregister();
const identity = { country: 'EL', vat: '012340000' };
assert.deepEqual(normalizeVat('GR', 'EL 012340000'), identity);
assert.equal(normalizeVat('EL', '12340000'), null);
assert.equal(canImportRegistry({ source: 'vies', identity, result: { status: 'invalid' } }), false);
const companyUrl = 'https://publicity.businessportal.gr/company/1234567890';
const copied = readFileSync(new URL('./fixtures/city-gemi-publicity.txt', import.meta.url), 'utf8');
const preview = readGemiProfile(identity, companyUrl, copied);
assert.ok(preview.lookup);
const { source: provider, result } = preview.lookup;
assert.equal(provider, 'gemi');
assert.equal(canImportRegistry(preview.lookup), true);
assert.equal(result.sourceUrl, companyUrl);
assert.equal(result.verification, 'publicity_copy');
assert.equal(result.name, 'ΔΟΚΙΜΑΣΤΙΚΗ ΕΤΑΙΡΕΙΑ ΙΚΕ');
assert.equal(result.registration, '001234567890');
assert.equal(result.euid, 'ELGEMI.001234567890');
assert.equal(result.address, 'ΔΕΙΓΜΑ 8, ΑΘΗΝΑΙΩΝ / ΚΕΝΤΡΙΚΟΥ ΤΟΜΕΑ ΑΘΗΝΩΝ, 12345');
assert.equal(result.city, 'ΑΘΗΝΑΙΩΝ');
assert.equal(result.postcode, '12345');
assert.equal(result.companyStatus, 'Ενεργή από 03/04/2020');
assert.equal(result.website, 'www.example.test');
assert.equal(result.email, 'office@example.test');
assert.equal(result.phone, '2100000000');
assert.deepEqual(readGemiProfile(identity, companyUrl, copied.replace('012340000', '012349999')),
  { code: 'GEMI_VAT_MISMATCH' });
assert.deepEqual(readGemiProfile(identity, companyUrl.replace('1234567890', '1234567891'), copied),
  { code: 'INVALID_GEMI_PROFILE' });
assert.deepEqual(readGemiProfile(identity, companyUrl, copied.slice(copied.indexOf('Αριθμός ΓΕΜΗ'))),
  { code: 'INVALID_GEMI_PROFILE' });
for (const url of [companyUrl + '?a=1', companyUrl.replace('https:', 'http:'),
  companyUrl.replace('publicity.businessportal.gr', 'publicity.businessportal.gr.example.test')]) {
  assert.deepEqual(readGemiProfile(identity, url, copied), { code: 'INVALID_GEMI_URL' });
}
const cropped = copied.slice(0, copied.indexOf('Εκτυπώσιμη μορφή'));
assert.equal(readGemiProfile(identity, companyUrl, cropped).lookup.result.email, undefined);

const original = globalThis.fetch;
try {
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
console.log('PASS: GEMI Publicity profile validation, VIES and approval eligibility');

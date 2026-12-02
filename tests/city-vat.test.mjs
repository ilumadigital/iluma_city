import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { normalizeVat, compareVatField } from '../lib/city-vat-fields.ts';

const hooks = registerHooks({
  resolve(specifier, context, next) {
    return next(specifier === 'server-only' ? 'data:text/javascript,export%20{}' : specifier, context);
  }
});
const { checkVies, checkBizList, bizListKeyFor } = await import('../lib/city-vat-providers.ts');
hooks.deregister();

const identity = { country: 'EL', vat: '012340000' };
assert.deepEqual(normalizeVat('GR', 'EL 012340000'), identity);
assert.deepEqual(normalizeVat('XI', 'XI123456789'), { country: 'XI', vat: '123456789' });
assert.equal(normalizeVat('US', '012340000'), null);
assert.equal(normalizeVat('EL', '12340000'), null);
assert.equal(normalizeVat('EL', 'EL012340000&extra=1'), null);
assert.equal(compareVatField('Δοκιμή Α.Ε.', 'ΔΟΚΙΜΗ ΑΕ'), 'matches');
assert.equal(compareVatField('Δοκιμή ΑΕ', 'Demo ΑΕ'), 'different');
assert.equal(compareVatField(null, 'some address'), 'unavailable');

const key = 'fixture-bizlist-key';
const organization = '11111111-1111-4111-8111-111111111111';
process.env.CITY_BIZLIST_API_KEY = key;
process.env.CITY_BIZLIST_ORGANIZATION_ID = organization;
assert.equal(bizListKeyFor(organization), key);
assert.equal(bizListKeyFor('22222222-2222-4222-8222-222222222222'), null);

const originalFetch = globalThis.fetch;
const vies = 'https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number';
const bizList = 'https://api.bizlist.gr/api/v1/companies/by-vat/EL012340000';
function response(provider, payload, status = 200) {
  const expected = provider === 'vies' ? vies : bizList;
  globalThis.fetch = async (url, init) => {
    assert.equal(url, expected);
    assert.equal(init.redirect, 'error');
    assert.equal(init.cache, 'no-store');
    if (provider === 'vies') {
      assert.equal(init.method, 'POST');
      assert.deepEqual(JSON.parse(init.body), { countryCode: 'EL', vatNumber: '012340000' });
      assert.equal(init.headers['X-API-Key'], undefined);
    } else {
      assert.equal(init.method, 'GET');
      assert.equal(init.headers['X-API-Key'], key);
      assert.equal(init.body, undefined);
    }
    return Response.json(payload, { status });
  };
}
const viesRecord = { countryCode: 'EL', vatNumber: '012340000', requestDate: '2026-01-01', valid: true,
  name: 'Δοκιμαστική επιχείρηση', address: 'Δείγμα 8' };
try {
  response('vies', viesRecord);
  assert.deepEqual(await checkVies(identity), {
    status: 'valid', name: viesRecord.name, address: viesRecord.address, requestDate: viesRecord.requestDate
  });
  response('vies', { ...viesRecord, valid: false });
  assert.deepEqual(await checkVies(identity), { status: 'invalid', requestDate: viesRecord.requestDate });
  response('vies', { ...viesRecord, valid: false, actionSucceed: false, errorWrappers: [{ error: 'MS_UNAVAILABLE' }] });
  assert.deepEqual(await checkVies(identity), { status: 'unavailable' });
  response('vies', { ...viesRecord, valid: false, userError: 'TIMEOUT' });
  assert.deepEqual(await checkVies(identity), { status: 'unavailable' });
  response('vies', { ...viesRecord, vatNumber: '999999999' });
  assert.deepEqual(await checkVies(identity), { status: 'needs_review' });

  const company = { vat: 'EL012340000', ar_gemh: 1230000000, name: 'Δοκιμαστική επιχείρηση',
    street: 'Δείγμα', street_number: '8', zip_code: '00000', city: 'Αθήνα',
    legal_type: { name: 'ΙΚΕ' }, persons: [{ name: 'fixture-private' }], financials: [{ amount: 99 }] };
  response('bizlist', company);
  assert.deepEqual(await checkBizList(identity, key), {
    status: 'found', name: company.name, address: 'Δείγμα 8, 00000 Αθήνα',
    registration: '1230000000', legalType: 'ΙΚΕ'
  });
  response('bizlist', { ...company, vat: '' });
  assert.deepEqual(await checkBizList(identity, key), { status: 'needs_review' });
  response('bizlist', {}, 404);
  assert.deepEqual(await checkBizList(identity, key), { status: 'not_found' });
  response('bizlist', {}, 402);
  assert.deepEqual(await checkBizList(identity, key), { status: 'insufficient_credits' });
  response('bizlist', { text: key }, 503);
  assert.deepEqual(await checkBizList(identity, key), { status: 'unavailable' });
} finally {
  globalThis.fetch = originalFetch;
}
console.log('PASS: VIES and BizList endpoints, exact VAT identity, status handling and comparison');

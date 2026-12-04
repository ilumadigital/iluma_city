import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { canImportRegistry, normalizeVat } from '../lib/city-vat-fields.ts';

const hooks = registerHooks({ resolve(specifier, context, next) {
  return next(specifier === 'server-only' ? 'data:text/javascript,export%20{}' : specifier, context);
}});
const { checkVies } = await import('../lib/city-vat-providers.ts');
hooks.deregister();

const greek = { country: 'EL', vat: '012340000' };
const german = { country: 'DE', vat: '123456789' };
assert.deepEqual(normalizeVat('GR', 'EL 012340000'), greek);
assert.deepEqual(normalizeVat('EL', 'GR012340000'), greek);
assert.deepEqual(normalizeVat('DE', 'de 123456789'), german);
assert.equal(normalizeVat('EL', '12340000'), null);

const original = globalThis.fetch;
const verified = {
  countryCode: 'EL', vatNumber: greek.vat, valid: true, userError: 'VALID',
  name: 'Δοκιμή', address: 'Οδός Δοκιμής 5', traderCity: 'Αθήνα', traderPostalCode: '12345'
};

function stubVies(identity, payload, status = 200) {
  globalThis.fetch = async (url, init) => {
    assert.equal(url, 'https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number');
    assert.equal(init.method, 'POST');
    assert.deepEqual(JSON.parse(init.body), { countryCode: identity.country, vatNumber: identity.vat });
    return Response.json(payload, { status });
  };
}

async function assertStatus(identity, payload, status, importable) {
  stubVies(identity, payload);
  const result = await checkVies(identity);
  assert.equal(result.status, status);
  assert.equal(canImportRegistry({ source: 'vies', identity, result }), importable);
  return result;
}

try {
  const valid = await assertStatus(greek, verified, 'valid', true);
  assert.deepEqual([valid.name, valid.address, valid.city, valid.postcode],
    ['Δοκιμή', 'Οδός Δοκιμής 5', 'Αθήνα', '12345']);
  const noDetails = await assertStatus(greek, { ...verified, name: 'N/A', address: '---' }, 'valid', true);
  assert.equal(noDetails.name, null);
  assert.equal(noDetails.address, null);
  await assertStatus(german, { ...verified, countryCode: german.country, vatNumber: german.vat }, 'valid', true);
  const invalid = await assertStatus(greek, { ...verified, valid: false, userError: 'INVALID' }, 'invalid', false);
  assert.equal(invalid.name, undefined);
  await assertStatus(greek, { ...verified, valid: false }, 'needs_review', false);
  await assertStatus(greek, { ...verified, vatNumber: '012349999' }, 'needs_review', false);
  await assertStatus(greek, {
    ...verified, valid: false, actionSucceed: false, errorWrappers: [{ error: 'MS_UNAVAILABLE' }]
  }, 'unavailable', false);
  stubVies(greek, {}, 503);
  assert.deepEqual(await checkVies(greek), { status: 'unavailable' });
} finally {
  globalThis.fetch = original;
}
console.log('PASS: VIES identity, supplied fields, missing details, and approval eligibility');

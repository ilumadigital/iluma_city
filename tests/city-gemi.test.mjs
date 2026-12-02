import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const hooks = registerHooks({
  resolve(specifier, context, next) {
    return next(specifier === 'server-only' ? 'data:text/javascript,export%20{}' : specifier, context);
  }
});
const { gemiKeyForOrganization, normalizeGemiVat, lookupGemiCompany, GemiUnavailable } =
  await import('../lib/city-gemi.ts');
hooks.deregister();

const vat = '012340000';
assert.equal(normalizeGemiVat('EL ' + vat), vat);
assert.equal(normalizeGemiVat('DE ' + vat), null);
assert.equal(normalizeGemiVat('000000000'), null);
assert.equal(normalizeGemiVat(vat + '&resultsSize=999'), null);

const key = 'fixture-registry-key';
const organization = '11111111-1111-4111-8111-111111111111';
process.env.CITY_GEMI_API_KEY = key;
process.env.CITY_GEMI_ORGANIZATION_ID = organization;
assert.equal(gemiKeyForOrganization(organization), key);
assert.equal(gemiKeyForOrganization('22222222-2222-4222-8222-222222222222'), null);

const hq = { afm: vat, arGemi: 123000, isBranch: false };
const branch = { afm: vat, arGemi: 567000, isBranch: true };
const detail = {
  ...hq, coNameEl: 'Δοκιμαστική επιχείρηση', city: 'Αθήνα', street: 'Δοκιμαστική οδός',
  streetNumber: '10', zipCode: '00000', legalType: { descr: 'Δοκιμή' }, status: { descr: 'Ενεργή' },
  persons: [{ name: 'fixture-secret' }]
};
const originalFetch = globalThis.fetch;
const base = '/api/opendata/v1/companies';
let requests = [];
function reply(search, company, status = 200) {
  requests = [];
  globalThis.fetch = async (url, init) => {
    assert.equal(url.origin, 'https://opendata-api.businessportal.gr');
    assert.equal(init.method, 'GET');
    assert.equal(init.cache, 'no-store');
    assert.equal(init.redirect, 'error');
    assert.equal(init.headers.api_key, key);
    requests.push(url.pathname);
    if (url.pathname === base) {
      assert.equal(url.searchParams.get('afm'), vat);
      return Response.json(search, { status });
    }
    assert.equal(url.pathname, base + '/123000');
    return Response.json(company);
  };
}
try {
  reply({ searchResults: [branch, hq] }, detail);
  const found = await lookupGemiCompany(vat, key);
  assert.equal(found.status, 'found');
  assert.equal(found.company.registration, '123000');
  assert.equal(found.company.name, detail.coNameEl);
  assert.equal(found.company.postcode, '00000');
  assert.ok(!JSON.stringify(found).includes('fixture-secret'));
  assert.equal(requests.length, 2);

  reply({ searchResults: [hq, { ...hq, arGemi: 789000 }] }, detail);
  assert.deepEqual(await lookupGemiCompany(vat, key), { status: 'needs_review' });
  assert.equal(requests.length, 1);
  reply({ searchResults: [branch] }, detail);
  assert.deepEqual(await lookupGemiCompany(vat, key), { status: 'needs_review' });
  reply({ searchResults: [hq] }, { ...detail, afm: '999999999' });
  assert.deepEqual(await lookupGemiCompany(vat, key), { status: 'needs_review' });
  reply({ searchResults: [] }, detail);
  assert.deepEqual(await lookupGemiCompany(vat, key), { status: 'not_found' });
  reply({ private: 'fixture-secret' }, null, 503);
  await assert.rejects(lookupGemiCompany(vat, key), error => error instanceof GemiUnavailable &&
    !String(error).includes('fixture-secret') && !String(error).includes(key));
} finally {
  globalThis.fetch = originalFetch;
}
console.log('PASS: GEMI lookup matches exact tax ID and head office, uses read-only GET, and returns only billing fields');

import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { MAX_MYDATA_XML_BYTES } from '../lib/mydata-parser.ts';
import { MydataReadError, safeMydataError } from '../lib/mydata-read-errors.ts';
import { parseMydataResponse } from '../lib/mydata-response-inspection.ts';

// Use the real server-only connector with Node, replacing only the Next-specific imports.
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'server-only') return nextResolve('data:text/javascript,export%20{}', context);
    if (specifier.startsWith('@/lib/')) {
      return nextResolve(new URL('../' + specifier.slice(2) + '.ts', import.meta.url).href, context);
    }
    return nextResolve(specifier, context);
  }
});
const { fetchMydataPage } = await import('../lib/city-mydata.ts');
hooks.deregister();

// Synthetic fixtures only. Do not fetch or persist actual AADE XML.
const confidential = 'fixture confidential server message';
const businessError = '<res:ResponseDoc xmlns:res="https://www.aade.gr/myDATA/response/v1.0">'
  + '<res:response><res:statusCode>ValidationError</res:statusCode><res:errors><res:error>'
  + '<res:code>105</res:code><res:message>' + confidential + '</res:message>'
  + '</res:error></res:errors></res:response></res:ResponseDoc>';
const requestedDoc = '<?xml version="1.0" encoding="utf-8"?><RequestedDoc xmlns="http://www.aade.gr/myDATA/invoice/v1.0">'
  + '<invoicesDoc><invoice><mark>9007199254740993</mark><issuer><vatNumber>012340000</vatNumber></issuer>'
  + '<counterpart><vatNumber>000045678</vatNumber><name>Test &amp; Co</name></counterpart>'
  + '<invoiceHeader><issueDate>2026-11-28</issueDate><invoiceType>2.1</invoiceType></invoiceHeader>'
  + '<invoiceSummary><totalNetValue>100.00</totalNetValue><totalVatAmount>24.00</totalVatAmount>'
  + '<totalGrossValue>124.00</totalGrossValue></invoiceSummary></invoice></invoicesDoc></RequestedDoc>';
const escape = xml => xml.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const wrap = xml => '<a:string xmlns:a="http://schemas.microsoft.com/2003/10/Serialization/">' + escape(xml) + '</a:string>';
const parsed = parseMydataResponse(requestedDoc, 200);
assert.equal(parsed.invoices[0].mark, '9007199254740993');
assert.equal(parsed.invoices[0].issuer_vat, '012340000');
assert.equal(parsed.invoices[0].counterpart_name, 'Test & Co');
assert.deepEqual(parseMydataResponse(wrap(requestedDoc), 200), parsed);
assert.deepEqual(parseMydataResponse('<string><![CDATA[' + requestedDoc + ']]></string>', 200), parsed);
assert.deepEqual(parseMydataResponse('<string>&#60;RequestedDoc/&#x3e;</string>', 200).invoices, []);
assert.deepEqual(parseMydataResponse('<RequestedDoc/>', 200).invoices, []);

function assertSafeError(code, status = 200, root = null, aadeCode = null) {
  return error => {
    assert.ok(error instanceof MydataReadError);
    const safe = safeMydataError(error);
    assert.equal(safe.code, code);
    assert.equal(safe.aadeHttpStatus, status);
    assert.equal(safe.aadeXmlRootElement, root);
    assert.equal(safe.aadeBusinessErrorCode, aadeCode);
    assert.ok(!JSON.stringify(safe).includes(confidential));
    assert.ok(!JSON.stringify(safe).includes('fixtureSecretRoot'));
    return true;
  };
}
assert.throws(() => parseMydataResponse(businessError, 200), assertSafeError('AADE_APPLICATION_ERROR', 200, 'ResponseDoc', '105'));
assert.throws(() => parseMydataResponse(wrap(businessError), 200), assertSafeError('AADE_APPLICATION_ERROR', 200, 'string', '105'));
assert.throws(() => parseMydataResponse(wrap(confidential), 200), assertSafeError('AADE_STRING_RESPONSE', 200, 'string'));
assert.throws(() => parseMydataResponse('<string/>', 200), assertSafeError('AADE_EMPTY_STRING_RESPONSE', 200, 'string'));
assert.throws(() => parseMydataResponse(wrap(escape(requestedDoc)), 200), assertSafeError('AADE_STRING_RESPONSE', 200, 'string'));
assert.throws(() => parseMydataResponse('<string><![CDATA[&lt;RequestedDoc/&gt;]]></string>', 200), assertSafeError('AADE_STRING_RESPONSE', 200, 'string'));
assert.throws(() => parseMydataResponse('<string><RequestedDoc/></string>', 200), assertSafeError('AADE_UNKNOWN_XML_DOCUMENT', 200, 'string'));
assert.throws(() => parseMydataResponse(wrap(wrap(requestedDoc)), 200), assertSafeError('AADE_UNKNOWN_XML_DOCUMENT', 200, 'string'));
assert.throws(() => parseMydataResponse(wrap('<RequestedDoc>'), 200), assertSafeError('AADE_NON_XML_RESPONSE', 200, 'string'));
assert.throws(() => parseMydataResponse(wrap('<RequestedDoc>Unexpected text</RequestedDoc>'), 200), assertSafeError('AADE_UNSUPPORTED_REQUESTED_DOC', 200, 'string'));
assert.throws(() => parseMydataResponse('<RequestedDoc><error>' + confidential + '</error></RequestedDoc>', 200), assertSafeError('AADE_UNSUPPORTED_REQUESTED_DOC', 200, 'RequestedDoc'));
assert.throws(() => parseMydataResponse('<fixtureSecretRoot>' + confidential + '</fixtureSecretRoot>', 200), assertSafeError('AADE_UNKNOWN_XML_DOCUMENT'));
assert.throws(() => parseMydataResponse('<RequestedDoc/><RequestedDoc/>', 200), assertSafeError('AADE_NON_XML_RESPONSE'));
const unsafe = '<!DOCTYPE RequestedDoc [<!ENTITY fixture SYSTEM "https://example.test/fixture">]><RequestedDoc>&fixture;</RequestedDoc>';
assert.throws(() => parseMydataResponse(unsafe, 200), assertSafeError('AADE_NON_XML_RESPONSE'));
assert.throws(() => parseMydataResponse(wrap(unsafe), 200), assertSafeError('AADE_NON_XML_RESPONSE', 200, 'string'));
const tooDeep = '<RequestedDoc>' + '<nested>'.repeat(100) + '</nested>'.repeat(100) + '</RequestedDoc>';
assert.throws(() => parseMydataResponse(wrap(tooDeep), 200), assertSafeError('AADE_NON_XML_RESPONSE', 200, 'string'));
assert.throws(() => parseMydataResponse('<RequestedDoc>' + 'α'.repeat(MAX_MYDATA_XML_BYTES / 2) + '</RequestedDoc>', 200),
  assertSafeError('AADE_NON_XML_RESPONSE'));
assert.throws(() => parseMydataResponse(businessError.replace('>105<', '>secret<'), 200),
  assertSafeError('AADE_APPLICATION_ERROR', 200, 'ResponseDoc'));

const originalFetch = globalThis.fetch;
const credentials = { username: 'fixture-user', subscriptionKey: 'fixture-key' };
const query = { mark: '0', dateFrom: '02/11/2026', dateTo: '02/12/2026' };
const args = { ...query, organization: 'synthetic' };
try {
  let reads = 0;
  globalThis.fetch = async (url, init) => {
    assert.equal(url.origin + url.pathname, 'https://mydatapi.aade.gr/myDATA/RequestTransmittedDocs');
    assert.deepEqual(Object.fromEntries(url.searchParams), query);
    reads++;
    assert.equal(init.method, 'GET');
    assert.equal(init.redirect, 'error');
    assert.equal(init.cache, 'no-store');
    assert.equal(init.body, undefined);
    assert.equal(init.headers['aade-user-id'], credentials.username);
    assert.equal(init.headers['ocp-apim-subscription-key'], credentials.subscriptionKey);
    return new Response(wrap(requestedDoc), { headers: { 'Content-Type': 'text/xml; charset=utf-8' } });
  };
  assert.deepEqual(await fetchMydataPage(args, credentials), parsed);
  // Each response fixture exercises a distinct request, independent of temporary caching.
  assert.equal(reads, 1);
  args.mark = '1';
  globalThis.fetch = async () => new Response(null, { status: 204 });
  assert.deepEqual((await fetchMydataPage(args, credentials)).invoices, []);
  args.mark = '2';
  globalThis.fetch = async () => new Response(requestedDoc, { headers: { 'Content-Type': 'text/plain' } });
  assert.deepEqual(await fetchMydataPage(args, credentials), parsed);
  args.mark = '3';
  globalThis.fetch = async () => new Response('{"message":"private"}', { headers: { 'Content-Type': 'application/json' } });
  await assert.rejects(fetchMydataPage(args, credentials), assertSafeError('AADE_NON_XML_RESPONSE'));
  globalThis.fetch = async () => new Response(new Uint8Array([0xff]));
  await assert.rejects(fetchMydataPage(args, credentials), assertSafeError('AADE_NON_XML_RESPONSE'));
  let cancelled = false;
  globalThis.fetch = async () => new Response(new ReadableStream({
    start(controller) { controller.enqueue(new Uint8Array(MAX_MYDATA_XML_BYTES + 1)); },
    cancel() { cancelled = true; }
  }));
  await assert.rejects(fetchMydataPage(args, credentials), assertSafeError('AADE_UNEXPECTED_RESPONSE'));
  assert.equal(cancelled, true);
  globalThis.fetch = async () => new Response(new ReadableStream({
    start(controller) { controller.error(new DOMException(confidential, 'TimeoutError')); }
  }));
  await assert.rejects(fetchMydataPage(args, credentials), assertSafeError('AADE_TIMEOUT'));
  let attempts = 0;
  globalThis.fetch = async () => {
    attempts++;
    return new Response(null, {status:429,headers:{'Retry-After':'60'}});
  };
  const failed = await Promise.allSettled([fetchMydataPage(args,credentials),
    fetchMydataPage({...args,source:'received'},credentials)]);
  for (const result of failed) {
    assert.equal(result.status,'rejected');
    assert.equal(safeMydataError(result.reason).httpStatus,429);
  }
  assert.equal(attempts,1);
} finally {
  globalThis.fetch = originalFetch;
}
console.log('PASS: myDATA read-only GET, XML envelopes, validation and redaction');

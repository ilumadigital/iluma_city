import assert from 'node:assert/strict';
import { inspectMydataResponse } from '../lib/mydata-response-inspection.ts';
import { MydataReadError, safeMydataError } from '../lib/mydata-read-errors.ts';

// Synthetic fixtures only. Do not fetch or persist actual AADE XML.
const businessError = '<res:ResponseDoc xmlns:res="https://www.aade.gr/myDATA/response/v1.0"><res:response><res:statusCode>ValidationError</res:statusCode><res:errors><res:error><res:code>105</res:code><res:message>Confidential server message</res:message></res:error></res:errors></res:response></res:ResponseDoc>';
const inspected=inspectMydataResponse(businessError);
assert.deepEqual(inspected,{shape:'AADE_APPLICATION_ERROR',aadeErrorCode:'105',rootElement:'ResponseDoc'});
const safe=safeMydataError(new MydataReadError(inspected.shape,200,inspected.aadeErrorCode));
assert.equal(safe.aadeBusinessErrorCode,'105');
assert.equal(safe.aadeHttpStatus,200);
assert.ok(!JSON.stringify(safe).includes('Confidential server message'));
assert.deepEqual(inspectMydataResponse('<RequestedDoc/>'),{shape:'AADE_UNSUPPORTED_REQUESTED_DOC',aadeErrorCode:null,rootElement:'RequestedDoc'});
assert.deepEqual(inspectMydataResponse('<html><body>Private data</body></html>'),{shape:'AADE_UNKNOWN_XML_DOCUMENT',aadeErrorCode:null,rootElement:'html'});
assert.deepEqual(inspectMydataResponse('<html>broken'),{shape:'AADE_NON_XML_RESPONSE',aadeErrorCode:null,rootElement:null});
assert.deepEqual(inspectMydataResponse('<!DOCTYPE x><ResponseDoc/>'),{shape:'AADE_NON_XML_RESPONSE',aadeErrorCode:null,rootElement:null});
const xmlNoError='<ResponseDoc><response><statusCode>TechnicalError</statusCode><errors><error><code>credential-key-secret</code></error></errors></response></ResponseDoc>';
assert.deepEqual(inspectMydataResponse(xmlNoError),{shape:'AADE_APPLICATION_ERROR',aadeErrorCode:null,rootElement:'ResponseDoc'});
assert.equal(new MydataReadError('AADE_APPLICATION_ERROR',200,'SECRET!').aadeErrorCode,null);
assert.equal(safeMydataError(new MydataReadError('AADE_UNKNOWN_XML_DOCUMENT',200,null,'html')).aadeXmlRootElement,'html');
assert.equal(safeMydataError(new MydataReadError('AADE_UNKNOWN_XML_DOCUMENT',200,null,'secret123456789')).aadeXmlRootElement,null);
assert.deepEqual(inspectMydataResponse('<?xml version="1.0"?><unknownRoot><private>hidden-PII</private></unknownRoot>'),
  {shape:'AADE_UNKNOWN_XML_DOCUMENT',aadeErrorCode:null,rootElement:'unknownRoot'});
assert.ok(!JSON.stringify(inspectMydataResponse('<privateRoot>SECRET VALUE</privateRoot>')).includes('SECRET VALUE'));
console.log('PASS: HTTP-200 AADE ResponseDoc safe classification, numeric error code, no XML/PII leakage');

import assert from 'node:assert/strict';
import { MydataReadError,categorizeHttpStatus,safeMydataError } from '../lib/mydata-read-errors.ts';

for (const [status, code] of [[400,'AADE_REQUEST_REJECTED'],[401,'AADE_AUTH_REJECTED'],[403,'AADE_AUTH_REJECTED'],[429,'AADE_RATE_LIMITED'],[500,'AADE_SERVICE_UNAVAILABLE'],[503,'AADE_SERVICE_UNAVAILABLE']]) {
  const safe=safeMydataError(categorizeHttpStatus(status));
  assert.equal(safe.code,code);
  assert.equal(safe.aadeHttpStatus,status);
  assert.ok(!JSON.stringify(safe).includes('secret'));
}
assert.equal(safeMydataError(new MydataReadError('AADE_TIMEOUT')).httpStatus,504);
assert.equal(safeMydataError(new MydataReadError('AADE_NETWORK_UNAVAILABLE')).code,'AADE_NETWORK_UNAVAILABLE');
assert.equal(safeMydataError(new MydataReadError('CITY_CREDENTIALS_UNREADABLE')).httpStatus,503);
const hidden='MYDATA_SUBSCRIPTION_KEY=sample-actual-secret-not-safe';
const result=safeMydataError(new Error(hidden));
assert.equal(result.code,'CITY_PREVIEW_ERROR');
assert.ok(!JSON.stringify(result).includes(hidden));
assert.ok(!JSON.stringify(result).includes('MYDATA_SUBSCRIPTION_KEY'));
console.log('PASS: myDATA 400/401/403/429/5xx mapping, timeout, network, encrypted keys and redaction');

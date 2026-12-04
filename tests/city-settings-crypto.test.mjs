import assert from 'node:assert/strict';
import { encryptMydataCredentials,decryptMydataCredentials } from '../lib/city-settings-crypto.ts';

const old=process.env.CITY_SETTINGS_ENCRYPTION_KEY;
process.env.CITY_SETTINGS_ENCRYPTION_KEY='9'.repeat(64);
const org1='11111111-1111-4111-8111-111111111111';
const org2='22222222-2222-4222-8222-222222222222';
const creds={username:'test-api-user',subscriptionKey:'synthetic-secret-not-real-00000001'};
const encrypted=encryptMydataCredentials(org1,creds);
assert.ok(encrypted.startsWith('v1.'));
assert.ok(!encrypted.includes(creds.username));
assert.ok(!encrypted.includes(creds.subscriptionKey));
assert.deepEqual(decryptMydataCredentials(org1,encrypted),creds);
const withIssuer={...creds,issuerVat:'012345678'};
assert.deepEqual(decryptMydataCredentials(org1,encryptMydataCredentials(org1,withIssuer)),withIssuer);
assert.notEqual(encryptMydataCredentials(org1,creds),encrypted,
  'Every encryption must use a fresh nonce');
assert.throws(()=>decryptMydataCredentials(org2,encrypted),
  'Encrypted values must be bound to their organization');
const broken=encrypted.split('.');
broken[3]=(broken[3][0]==='A'?'B':'A')+broken[3].slice(1);
assert.throws(()=>decryptMydataCredentials(org1,broken.join('.')),
  'Tampered secret must be rejected');
process.env.CITY_SETTINGS_ENCRYPTION_KEY='bad';
assert.throws(()=>encryptMydataCredentials(org1,creds),/CITY_SETTINGS_KEY_MISSING/);
if (old===undefined) delete process.env.CITY_SETTINGS_ENCRYPTION_KEY;
else process.env.CITY_SETTINGS_ENCRYPTION_KEY=old;
console.log('PASS: AES-256-GCM encrypted settings, tenant-bound AAD, tamper rejection, missing key');

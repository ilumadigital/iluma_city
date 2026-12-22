import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { issueProof, proofRemaining, proofCookie, proofLifetime } from '../lib/city-login-proof.ts';

const origin = 'https://city.example.test';
const now = Date.now();
const secret = randomBytes(32).toString('hex');

test('An approval lasts five minutes on the issuing CITY origin only', () => {
  const grant = issueProof(origin, secret, now);
  assert.notEqual(grant, issueProof(origin, secret, now));
  assert.equal(proofLifetime, 300);
  assert.equal(proofRemaining(grant, origin, secret, now), 300000);
  assert.equal(proofRemaining(grant, origin, secret, now + 299999), 1);
  assert.equal(proofRemaining(grant, origin, secret, now + 300000), 0);
  assert.equal(proofRemaining(grant, origin, secret, now - 1), 0);
  assert.equal(proofRemaining(grant, 'https://other.example.test', secret, now), 0);
  assert.equal(proofRemaining(grant, origin, secret + 'rotated', now), 0);
  assert.equal(proofRemaining(grant, origin, '', now), 0);
  assert.throws(() => issueProof(origin, '', now));
});

test('Reject client flags, malformed grants and modified signatures', () => {
  const valid = issueProof(origin, secret, now);
  for (const token of [
    null,
    undefined,
    '',
    'invalid',
    'true',
    valid + 'x',
    valid.replace(String(now), String(now - 1)),
    valid.slice(0, -1) + (valid.endsWith('X') ? 'Y' : 'X'),
  ]) {
    assert.equal(proofRemaining(token, origin, secret, now), 0);
  }
  assert.deepEqual(proofCookie(origin), {
    name: '__Host-city-entry',
    options: { secure: true, httpOnly: true, sameSite: 'strict', path: '/' },
  });
});

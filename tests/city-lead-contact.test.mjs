import test from 'node:test';
import assert from 'node:assert/strict';
import { leadCall, leadEmail, firstContactEmail } from '../lib/city-lead-contact.ts';
import { personalized, missedText } from '../lib/city-message-fields.ts';

test('local and international Greek mobile and landline formats use the dialer', () => {
  for (const phone of ['6900000000', '+30 690 000 0000', '0030 (690) 000-0000', '306900000000']) {
    assert.deepEqual(leadCall(phone), { kind: 'tel', href: 'tel:+306900000000' });
  }
  assert.equal(leadCall('6850000000').href, 'tel:+306850000000');
  assert.equal(leadCall('+30 800 000 0000').href, 'tel:+308000000000');
  assert.equal(leadCall('210.000.0000').href, 'tel:+302100000000');
  assert.equal(leadCall('+30 231 000 0000').href, 'tel:+302310000000');
});

test('international calls open the matching WhatsApp conversation without a draft message', () => {
  for (const phone of ['+44 7700 900000', '0044(7700)900-000']) {
    assert.deepEqual(leadCall(phone), { kind: 'whatsapp', href: 'https://wa.me/447700900000' });
  }
  assert.equal(leadCall('+1 (202) 555-0101').href, 'https://wa.me/12025550101');
  assert.equal(leadCall('+357 99 000 000').href, 'https://wa.me/35799000000');
});

test('do not invent country codes, dial malformed values or pass through URL parameters', () => {
  for (const input of [null, '', '6173210024', '003069', '++44123456789', '+0123456789', '+3012345678',
    '+1234567890123456', '+12025550101?text=hi', '2100000000;ext=42', 'javascript:1234567890']) {
    assert.equal(leadCall(input), null);
  }
});

test('prefer form email and fall back to the CRM field when missing', () => {
  const lead = { email: 'crm@example.test', website_details: { email: ' form@example.test ' } };
  assert.equal(leadEmail(lead), 'form@example.test');
  assert.equal(leadEmail({ ...lead, website_details: { email: ' ' } }), lead.email);
  assert.equal(leadEmail({ website_details: { email: {} } }), '');
});

test('first contact is personalized independently of missed calls', () => {
  const result = personalized({ ...firstContactEmail, channel: 'email', audience: 'single' },
    { name: 'Μαρία', company: 'Sample' });
  assert.match(result.body, /Μαρία/);
  assert.match(result.subject, /ILUMA/);
  assert.doesNotMatch(result.body, /σας καλέσαμε/);
  assert.match(missedText.email, /σας καλέσαμε/);
});

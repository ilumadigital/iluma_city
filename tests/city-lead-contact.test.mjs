import test from 'node:test';
import assert from 'node:assert/strict';
import { leadCall, leadEmail, firstContactEmail } from '../lib/city-lead-contact.ts';
import { leadVCard } from '../lib/city-lead-vcard.ts';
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

test('one vCard uses the person from the form and only the requested contact fields', () => {
  const card = leadVCard({
    company_name: 'Private company', phone: '690 000 0000', email: 'other@example.test',
    website_details: { fullName: '  Μαρία  Ελένη Παππά ', email: 'maria@example.test', message: 'Private' },
    notes: ['Internal'],
  });
  assert.equal(card, [
    'BEGIN:VCARD', 'VERSION:3.0', 'N:Παππά;Μαρία Ελένη;;;', 'FN:Μαρία Ελένη Παππά',
    'ORG:ILUMA CRM LEAD', 'TEL;TYPE=CELL:+306900000000', 'EMAIL;TYPE=INTERNET:maria@example.test',
    'END:VCARD', '',
  ].join('\r\n'));
});

test('manual leads retain a single display name and international numbers, never WhatsApp links', () => {
  const lead = { company_name: 'Example Studio', phone: '0044(7700)900-000', email: 'crm@example.test' };
  const card = leadVCard(lead);
  assert.match(card, /N:;Example Studio;;;\r\nFN:Example Studio\r\nORG:ILUMA CRM LEAD\r\n/);
  assert.match(card, /TEL;TYPE=VOICE:\+447700900000\r\nEMAIL;TYPE=INTERNET:crm@example.test/);
  assert.match(leadVCard({ ...lead, phone: '6173210024' }), /TEL;TYPE=VOICE:6173210024\r\n/);
  assert.match(leadVCard({ ...lead, phone: '210.000.0000' }), /TEL;TYPE=VOICE:\+302100000000/);
  assert.doesNotMatch(leadVCard({ company_name: 'Νίκη', phone: null }), /TEL|EMAIL/);
});

test('vCard escapes separators, prevents new properties and folds long Greek names by UTF-8 bytes', () => {
  const name = 'Εταιρεία, Α;Β\\Γ ' + 'Αθήνα'.repeat(20);
  const card = leadVCard({
    company_name: name + '\r\nORG:Other', website_details: { fullName: '  ' },
    phone: '6900000000\r\nTEL:123', email: 'a@example.test\nNOTE:private',
  });
  for (const line of card.split('\r\n')) assert.ok(Buffer.byteLength(line) <= 75);
  const unfolded = card.replaceAll('\r\n ', '');
  assert.ok(unfolded.includes('FN:Εταιρεία\\, Α\\;Β\\\\Γ ' + 'Αθήνα'.repeat(20) + ' ORG:Other\r\n'));
  assert.equal(unfolded.match(/^ORG:/gm).length, 1);
  assert.doesNotMatch(unfolded, /^(TEL|EMAIL|NOTE)/m);
});

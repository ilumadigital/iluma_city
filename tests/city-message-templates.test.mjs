import test from 'node:test';
import assert from 'node:assert/strict';
import { encoding } from '../lib/city-bulker.ts';
import { athensDay } from '../lib/city-live-fields.ts';
import { personalized } from '../lib/city-message-fields.ts';
import {
  choices,
  fillTemplate,
  meetingValues,
  privateLink,
  templateCopy,
  templates,
} from '../lib/city-message-templates.ts';

const link = 'https://meet.google.com/xxx-xxxx-xxx';
const values = {
  date: '2027-01-15',
  time: '11:30',
  address: 'ΛΕΩΦ. ΚΗΦΙΣΙΑΣ 120, ΑΘΗΝΑ',
  offer_link: 'https://city.iluma.gr/offer/' + 'X'.repeat(22),
  meet_link: link,
  meeting_details: link,
  preview_link: 'https://example.com/' + 'a'.repeat(35),
  from_date: '2026-12-28',
  to_date: '2027-01-02',
};
function copy(template, channel = 'sms', fields = {}) {
  return {
    ...templateCopy(template, channel),
    channel,
    audience: 'single',
    source: 'client',
    template,
    compact: true,
    values: { ...values, ...(template === 'reminder' && { date: athensDay(new Date()) }), ...fields },
  };
}

test('All twelve pairs have complete emails and one GSM-7 SMS with representative field values', () => {
  const lengths = templates.map(({ id }) => {
    const email = fillTemplate(copy(id, 'email'));
    assert.ok(email.subject && email.body);
    assert.doesNotMatch(email.subject + email.body, /[{}]/);
    const sms = personalized(fillTemplate(copy(id)), {});
    // Measure the public offer link in its protocol-free SMS form.
    const meter = encoding(sms.body.replace('https://city.iluma.gr/', 'city.iluma.gr/'));
    assert.equal(meter.coding, '0', id);
    assert.equal(meter.parts, 1, id);
    assert.doesNotMatch(sms.body, /[{}]/);
    return meter.length;
  });
  assert.deepEqual(lengths, [99, 78, 121, 110, 125, 130, 99, 131, 106, 110, 135, 121]);
});

test('Single, bulk and customer-only options are enforced even for edited drafts', () => {
  assert.equal(choices('single', 'client').length, 12);
  assert.equal(choices('single', 'lead').length, 10);
  assert.deepEqual(
    choices('clients').map((t) => t.id),
    ['feedback', 'invitation', 'closure', 'holidays'],
  );
  for (const audience of ['leads', 'all']) {
    assert.deepEqual(
      choices(audience).map((t) => t.id),
      ['invitation', 'closure', 'holidays'],
    );
    for (const template of ['meet', 'offer', 'visit', 'feedback', 'reminder', 'design'])
      assert.throws(() => fillTemplate({ ...copy(template), audience }));
  }
  assert.throws(() => fillTemplate({ ...copy('offer'), source: 'lead' }));
  assert.throws(() => fillTemplate(copy('missing')));
  for (const url of [link, values.offer_link, 'city.iluma.gr/pay/abcd']) assert.ok(privateLink(url));
  assert.ok(!privateLink('https://iluma.gr/'));
  const edited = { ...copy('meet', 'email'), body: 'Τα λέμε στις {time}, {name}.' };
  assert.equal(personalized(fillTemplate(edited), { name: 'Έλενα' }).body, 'Τα λέμε στις 11:30, Έλενα.');
  const manual = { body: 'Δικό μου μήνυμα', subject: 'Γεια σας' };
  assert.deepEqual(fillTemplate(manual), manual);
});

test('Meeting fields use local Athens dates and reject missing, stale or invalid values', () => {
  const fields = meetingValues({ kind: 'meet', starts: Date.parse('2027-01-14T22:30:00Z'), meet: link });
  assert.equal(fields.date, '2027-01-15');
  assert.equal(fields.time, '00:30');
  assert.equal(fields.meeting_details, link);
  assert.match(fillTemplate(copy('meet', 'email', fields)).subject, /15\/01\/2027/);
  for (const bad of [
    { date: '2027-02-29' },
    { time: '25:01' },
    { meet_link: 'https://meet.google.com.example.com/x' },
    { meet_link: '' },
  ])
    assert.throws(() => fillTemplate(copy('meet', 'sms', bad)));
  assert.throws(() => fillTemplate(copy('design', 'email', { preview_link: 'javascript:alert(1)' })));
  assert.throws(() => fillTemplate(copy('reminder', 'sms', { date: '2001-02-03' })));
  assert.throws(() => fillTemplate(copy('closure', 'email', { to_date: '2026-12-15' })));
  assert.throws(() => fillTemplate({ ...copy('holidays'), body: '{address}' }));
});

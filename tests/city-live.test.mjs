import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { leadClock, athensDay, recentTransmission } from '../lib/city-live-fields.ts';
import { subscription } from '../lib/city-push-fields.ts';

test('Lead thresholds use server time and include the exact boundary', () => {
  const created = '2026-12-22T00:00:00Z';
  const at = (seconds) => leadClock(created, Date.parse(created) + 1000 * seconds);
  assert.equal(at(0).time, '24:00:00');
  assert.equal(at(16 * 3600 - 1).color, 'green');
  assert.deepEqual(at(16 * 3600), { color: 'orange', seconds: 28800, time: '08:00:00' });
  assert.equal(at(22 * 3600 - 1).color, 'orange');
  assert.deepEqual(at(22 * 3600), { color: 'red', seconds: 7200, time: '02:00:00' });
  assert.equal(at(25 * 3600).time, '00:00:00');
});
test('myDATA uses seven Athens calendar dates, outgoing only', () => {
  const today = athensDay(new Date('2026-12-21T22:01:00Z'));
  assert.equal(today, '2026-12-22');
  const doc = { issue_date: '2026-12-16', source: 'transmitted' };
  assert.ok(recentTransmission(doc, today));
  for (const edit of [
    { issue_date: '2026-12-15' },
    { issue_date: '2026-12-23' },
    { cancelled_by_mark: '109' },
    { source: 'received' },
  ])
    assert.equal(recentTransmission({ ...doc, ...edit }, today), false);
});
test('Push endpoints are restricted to notification providers', () => {
  const keys = { auth: 'a'.repeat(22), p256dh: 'b'.repeat(87) };
  for (const endpoint of [
    'https://web.push.apple.com/id/a',
    'https://fcm.googleapis.com/fcm/send/a',
    'https://updates.push.services.mozilla.com/wpush/v2/a',
  ])
    assert.deepEqual(subscription({ endpoint, keys }), { endpoint, keys });
  for (const endpoint of [
    'http://web.push.apple.com/id',
    'https://web.push.apple.com.example.test/a',
    'https://localhost/a',
    'https://fcm.googleapis.com:3000/a',
  ])
    assert.equal(subscription({ endpoint, keys }), null);
});
test('Calendar has stable IDs, Athens time, optional invitation and Meet only on demand', async () => {
  const hooks = registerHooks({
    resolve(specifier, ctx, next) {
      if (specifier === 'server-only') return next('data:text/javascript,export{}', ctx);
      if (specifier === './city-tenant')
        return next('data:text/javascript,export class CityAccessError extends Error{}', ctx);
      return next(specifier, ctx);
    },
  });
  const { appointment, contactEvent } = await import('../lib/city-calendar.ts');
  hooks.deregister();
  const contact={id:'first',lead_id:'test',company_name:'Bonnie',service:'SEO',contact_on:'2027-02-03',note:'private'};
  const event=contactEvent('org',contact);
  assert.deepEqual(event,{
    id:event.id,summary:'ΕΠΙΚΟΙΝΩΝΙΑ - Bonnie - SEO',start:{date:'2027-02-03'},end:{date:'2027-02-04'}
  });
  assert.equal(contactEvent('org', contact).id,event.id);
  assert.notEqual(contactEvent('other', contact).id,event.id);
  assert.notEqual(contactEvent('org', {...contact,id:'rescheduled'}).id,event.id);
  assert.equal(contactEvent('org',{...contact,contact_on:'2027-03-28'}).end.date,'2027-03-29');
  const values = { lead: 'test', when: '2032-01-20T14:30', minutes: '30', kind: 'meet' };
  const make = (input = {}) => appointment({ ...values, ...input }, 'org', 'Example');
  assert.equal(make().id, make().id);
  assert.equal(make().start.dateTime, '2032-01-20T14:30:00.000+02:00');
  assert.equal(make().end.dateTime, '2032-01-20T15:00:00.000+02:00');
  assert.equal(make().conferenceData.createRequest.conferenceSolutionKey.type, 'hangoutsMeet');
  assert.equal(make().attendees, undefined);
  const visit = make({ kind: 'visit', location: 'Αθήνα', guest: 'contact@example.test' });
  assert.notEqual(make().id, visit.id);
  assert.equal(visit.conferenceData, undefined);
  assert.equal(visit.attendees[0].email, 'contact@example.test');
  assert.throws(() => make({ kind: 'visit' }));
  assert.throws(() => make({ when: '2032-03-28T03:30' }));
  assert.throws(() => make({ when: '2032-10-31T03:30' }));
});

import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { leadClock, athensDay, recentTransmission } from '../lib/city-live-fields.ts';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import manifest from '../app/manifest.ts';
import { pushMessage, subscription } from '../lib/city-push-fields.ts';
import { renderPush, samplePush, scenarios, standardTemplate, templateIssue, templateKey } from '../lib/city-push-templates.ts';

test('Every push scenario has an editable default and a matching sample', () => {
  assert.equal(new Set(scenarios.map(s => s.key)).size, 14);
  for (const {key, kind, sample} of scenarios) {
    assert.equal(templateKey(kind, sample), key);
    const template = standardTemplate(key);
    assert.equal(templateIssue(template), '');
    assert.deepEqual(samplePush(template), pushMessage(kind, sample));
    assert.deepEqual(renderPush(kind, sample, template), pushMessage(kind, sample));
    assert.equal(renderPush(kind, sample, {...template, enabled:false}), null);
    assert.equal(renderPush(kind, sample, {...template, title:'Μήνυμα'}).title, 'Μήνυμα');
  }
  assert.deepEqual(renderPush('lead', {}, standardTemplate('lead')), pushMessage('lead', {}));
  assert.deepEqual(renderPush('payment', {method:'cash'}, standardTemplate('cash')), pushMessage('payment', {method:'cash'}));
});

test('Push copy only accepts allowed markers, retains the destination and treats labels as plain text', () => {
  const template = {...standardTemplate('offer'), title:'Ναι · {προσφορά}', body:'{εταιρεία} • {εταιρεία}'};
  const facts = {company:'Στούντιο', offerTitle:'{εταιρεία}', offerId:'offer-id', notes:'internal'};
  assert.deepEqual(renderPush('offer', facts, template), {
    title:'Ναι · {εταιρεία}', body:'Στούντιο • Στούντιο', path:'/proposals#offer-offer-id',
  });
  assert.equal(renderPush('offer', {}, template).title, 'Ναι · —');
  assert.equal(renderPush('offer', facts, {...template, key:'lead', enabled:false}).title, pushMessage('offer',facts).title);
  for (const title of ['  ', 'a'.repeat(141), '{ποσό}', '{notes}', '{email}', '{{εταιρεία}}','{έργο', 'x\u202ey'])
    assert.ok(templateIssue({...template, title}));
  for (const bad of [undefined, null, {}, {...template,key:'constructor'}, {...template,enabled:1}, {...template,version:-1}])
    assert.ok(templateIssue(bad));
  const oversized = renderPush('offer',{company:'😀'.repeat(500)},
    {...template, title:'{εταιρεία}'.repeat(10), body:'{εταιρεία}'.repeat(20)});
  assert.ok(Array.from(oversized.title).length <= 140 && Array.from(oversized.body).length <= 280);
  assert.ok(Buffer.byteLength(JSON.stringify(oversized)) < 2400);
  assert.equal(renderPush('payment', {amountCents:'100', method:'bank_transfer'},
    {...standardTemplate('bank'),title:'Πίστωση {ποσό}'}).title,'Πίστωση 1,00 €');
});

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

test('ILUMA CRM uses a stable app id and the compact name for constrained surfaces', () => {
  const app = manifest();
  assert.equal(app.name, 'ILUMA CRM');
  assert.equal(app.short_name, 'ILM CRM');
  assert.equal(app.id, '/home');
  assert.deepEqual(pushMessage('test'), {
    title: 'ILUMA CRM',
    body: 'Οι ειδοποιήσεις λειτουργούν κανονικά.',
    path: '/settings?push=1',
  });
});

test('Lead pushes include the permitted name and service, without raw fields or internal notes', () => {
  const lead = {
    leadName: 'Μαρία \n Παππά',
    company: 'ΑΛΦΑ',
    service: '\u202eSEO',
    notes: 'private',
    email: 'private@example.test',
  };
  const msg = pushMessage('lead', lead);
  assert.equal(msg.title, 'Νέο Lead · Μαρία Παππά θέλει SEO');
  assert.ok(!JSON.stringify(msg).includes('private'));
  assert.equal(pushMessage('lead', { company: 'ΑΛΦΑ' }).title, 'Νέο Lead · ΑΛΦΑ');
  assert.equal(pushMessage('lead', { ...lead, followup: true }).title, 'Επικοινωνία · Μαρία Παππά · SEO');
  assert.match(pushMessage('orange', lead).title, /Μαρία Παππά.*8 ώρ/);
  assert.match(pushMessage('red', lead).title, /Μαρία Παππά.*2 ώρ/);
  assert.equal(pushMessage('converted', lead).title, 'Το Lead Μαρία Παππά έγινε πελάτης · ΑΛΦΑ.');
  assert.ok(
    Buffer.byteLength(JSON.stringify(pushMessage('lead', { ...lead, service: '👍'.repeat(5000) }))) < 2000,
  );
});

test('Financial titles distinguish a declaration from a payment, with exact cents and no invented amount', () => {
  const facts = { company: 'ΑΛΦΑ', amountCents: '140120', currency: 'EUR', project: 'E-shop' };
  assert.equal(pushMessage('offer', { offerTitle: 'E-shop' }).title, 'Η προσφορά «E-shop» έγινε δεκτή.');
  assert.equal(
    pushMessage('deposit', { ...facts, amountCents: null }).title,
    'ΑΛΦΑ δήλωσε κατάθεση για το έργο «E-shop».',
  );
  assert.equal(pushMessage('deposit', facts).title, 'ΑΛΦΑ δήλωσε κατάθεση 1.401,20 € για το έργο «E-shop».');
  assert.equal(
    pushMessage('payment', { ...facts, method: 'bank_transfer' }).title,
    'ΑΛΦΑ έκανε κατάθεση 1.401,20 € για το έργο «E-shop».',
  );
  assert.equal(
    pushMessage('payment', { ...facts, method: 'other', nexi: true }).title,
    'ΑΛΦΑ έκανε πληρωμή μέσω Nexi 1.401,20 € για το έργο «E-shop».',
  );
  assert.doesNotMatch(pushMessage('payment', { ...facts, method: 'other', reference: 'Nexi' }).title, /Nexi/);
  assert.match(
    pushMessage('payment', { ...facts, method: 'cash', currency: 'USD' }).title,
    /με μετρητά.*1.401,20.*\$/,
  );
  assert.equal(pushMessage('invoice', facts).title, 'To Do · Στείλε τιμολόγιο · ΑΛΦΑ · 1.401,20 €');
  assert.equal(pushMessage('receipt', facts).title, 'Είσπραξη παραστατικού · ΑΛΦΑ · 1.401,20 €');
});

test('Service worker renders event titles and restricts offer and client destinations', async () => {
  const events = {};
  const origin = 'https://crm.example.test';
  let notification, opened;
  const self = {
    location: { origin },
    addEventListener(name, handler) {
      events[name] = handler;
    },
    registration: {
      async showNotification(title, options) {
        notification = { title, ...options };
      },
    },
    clients: {
      async matchAll() {
        return [];
      },
      async openWindow(url) {
        opened = url;
      },
    },
  };
  runInNewContext(readFileSync(new URL('../public/city-sw.js', import.meta.url), 'utf8'), { self, URL });
  let done;
  const waitUntil = (task) => {
    done = task;
  };
  const id = '00000000-0000-4000-8000-000000000001';
  const offer = pushMessage('offer', { offerId: id, offerTitle: 'E-shop' });
  events.push({ data: { json: () => offer }, waitUntil });
  await done;
  assert.equal(notification.title, offer.title);
  assert.equal(notification.icon, manifest().icons.find(icon => icon.sizes === '192x192').src);
  assert.equal(notification.data.path, '/proposals#offer-' + id);
  const click = async (path) => {
    events.notificationclick({ notification: { close() {}, data: { path } }, waitUntil });
    await done;
    return opened;
  };
  assert.equal(await click(notification.data.path), origin + offer.path);
  assert.equal(await click(pushMessage('converted', { clientId: id }).path), origin + '/clients/' + id);
  for (const path of [
    '//outside.example.test',
    '/clients/../settings',
    '/proposals#offer-' + id + '?next=abc',
  ])
    assert.equal(await click(path), origin + '/home');
  events.push({ waitUntil });
  await done;
  assert.equal(notification.title, 'ILUMA CRM');
});

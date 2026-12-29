import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { monthGrid, bookingUntil } from '../lib/city-agenda-fields.ts';
import { agendaPushes } from '../lib/city-agenda-push.ts';
import { leadClock, athensDay, recentTransmission } from '../lib/city-live-fields.ts';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import manifest from '../app/manifest.ts';
import { pushMessage, subscription } from '../lib/city-push-fields.ts';
import { renderPush, samplePush, scenarios, standardTemplate, templateIssue, templateKey } from '../lib/city-push-templates.ts';
import { cityDate, cityLocalDateTime, cityTimestamp, cityDayAt, maskCityDate, parseCityDate } from '../lib/city-dates.ts';

test('CITY enters day first and keeps calendar dates and local times independent of the client timezone', () => {
  for (const [iso, shown] of [
    ['2027-04-10', '10/04/2027'],
    ['2027-10-04', '04/10/2027'],
    ['2028-02-29', '29/02/2028'],
    ['2027-01-01', '01/01/2027'],
  ]) {
    assert.equal(cityDate(iso), shown);
    assert.equal(parseCityDate(shown), iso);
    assert.equal(maskCityDate(shown.replaceAll('/', '')), shown);
    assert.equal(maskCityDate(shown), shown);
    assert.equal(cityLocalDateTime(iso + 'T09:05'), shown + ' 09:05');
    assert.equal(parseCityDate(shown + ' 09:05', true), iso + 'T09:05');
  }
  let typed = '';
  for (const digit of '100420270905') typed = maskCityDate(typed + digit, true);
  assert.equal(typed, '10/04/2027 09:05');
  assert.equal(parseCityDate(typed, true), '2027-04-10T09:05');
  for (const invalid of ['04/30/2027', '31/04/2027', '29/02/2027', '00/05/2027', '01/01/0000',
    '01/01/27', '04/1/2027', '2027-04-10', '12/12/20277', '01/01/2027 09:00']) {
    assert.equal(parseCityDate(maskCityDate(invalid)), null, invalid);
  }
  for (const invalid of ['10/04/2027', '10/04/2027 24:00', '10/04/2027 10:60', '31/06/2027 08:15']) {
    assert.equal(parseCityDate(invalid, true), null, invalid);
  }
  assert.equal(cityDayAt('2026-12-31T22:00:00Z'), '01/01/2027');
  assert.equal(cityTimestamp('2027-07-14T21:15:03Z'), '15/07/2027 00:15');
  assert.equal(cityTimestamp('2027-07-14T21:15:03Z', true), '15/07/2027 00:15:03');
});

test('Every push scenario has an editable default and a matching sample', () => {
  assert.equal(new Set(scenarios.map(s => s.key)).size, 18);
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

test('Athens daily summary and per-event reminders use different stable keys', () => {
  const day='2026-12-24';
  const event={id:'a',kind:'calendar',stage:'Ραντεβού',title:'Σχεδιασμός',day,through:day,time:'10:30'};
  const allDay={...event,id:'b',kind:'contact',time:'',title:'Private number'};
  const slots=[event,allDay,{...event,id:'c',stage:'Ακυρώθηκε'},
    {...event,id:'d',kind:'to-do',stage:'Ολοκληρώθηκε'}];
  const morning=Date.parse(day+'T08:00:00Z');
  assert.deepEqual(agendaPushes([],morning),[]);
  assert.deepEqual(agendaPushes(slots,morning-1),[]);
  const due=agendaPushes(slots,morning);
  assert.deepEqual(due.map(x=>x.kind),['event','agenda']);
  assert.deepEqual(due[1].facts,{eventCount:'2'});
  assert.equal(due[1].ref,day);
  assert.equal(due[0].facts.eventTime,'10:30');
  assert.deepEqual(agendaPushes(slots,morning+60000),due);
  assert.deepEqual(agendaPushes(slots,morning+30*60000),[]);
  assert.deepEqual(agendaPushes([{...event,time:'11:00'}],morning).map(x=>x.kind),['agenda']);
  const moved=agendaPushes([{...event,time:'11:00'}],morning+30*60000);
  assert.notEqual(moved[0].ref,due[0].ref);
  assert.equal(agendaPushes([{...allDay,time:'10:30'}],morning)[0].facts.eventTitle,'Επικοινωνία με lead');
  const next={...event,day:'2027-07-01',through:'2027-07-01',time:'00:10'};
  assert.equal(agendaPushes([next],Date.parse('2027-06-30T20:40:00Z'))[0].kind,'event');
  assert.equal(agendaPushes([next],Date.parse('2027-07-01T07:00:00Z'))[0].kind,'agenda');
  const dst={...event,starts:Date.parse('2027-10-31T03:15:00+02:00'),time:'03:15',day:'2027-10-31',through:'2027-10-31'};
  assert.equal(agendaPushes([dst],dst.starts-1800000)[0].facts.eventTime,'03:15');
});

test('Calendar and myDATA template fields stay scoped and keep MARK as text',()=>{
  const income={...standardTemplate('income'),body:'{ΜΑΡΚ} · {ποσό}'};
  assert.equal(templateIssue(income),'');
  assert.equal(renderPush('income',{invoiceMark:'99999999999999999999',amountCents:'100'},income).body,
    '99999999999999999999 · 1,00 €');
  assert.ok(templateIssue({...standardTemplate('agenda'),body:'{ΜΑΡΚ}'}));
  assert.ok(templateIssue({...standardTemplate('event'),body:'{τηλέφωνο}'}));
  assert.equal(samplePush(standardTemplate('event')).path,'/calendar');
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
  assert.equal(await click(pushMessage('agenda').path),origin+'/calendar');
  assert.equal(await click(pushMessage('event').path),origin+'/calendar');
  assert.equal(await click(pushMessage('income').path),origin+'/invoices');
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

import {leadNext,meetingTime,noteVat} from '../lib/city-lead-next.ts';

const now=Date.parse('2026-12-23T19:00:00Z');
const iso=offset=>new Date(now+offset).toISOString();
const fresh={status:'to_call',created_at:iso(-86400000),timer_started_at:null,contact:null,notes:[]};
const hint=(text,changes={})=>leadNext({...fresh,notes:[{text,at:iso(0)}],...changes},[],now).next;
const meet={kind:'meet',starts:now-600000,ends:now+1200000,meet:'https://meet.google.com/example'};
test('Next action uses the actual status transition, latest note and active lead cycle',()=>{
  assert.equal(leadNext(fresh,[],now).next.label,'First Call');
  const retry={...fresh,status:'retry',call_started_at:iso(-1800000),notes:[{text:'Audit',at:iso(-2000000)}]};
  assert.notEqual(leadNext(retry,[],now-1).next.label,'Αναμονή για Notes');
  assert.equal(leadNext(retry,[],now).next.label,'Αναμονή για Notes');
  assert.equal(hint('Δεν απάντησε, πάρε αύριο στις 9 μμ',{status:'retry',call_started_at:iso(-2000000)}).detail,'24/12/2026 · 9 μμ');
  assert.equal(leadNext({...retry,notes:[{text:'Θέλει προσφορά',at:iso(-60000)},...retry.notes]},[],now).next.label,'Ετοίμασε προσφορά');
  assert.equal(hint('Έστειλα προσφορά').label,'Ζήτησε απάντηση για την προσφορά');
  assert.equal(hint('Δεν έστειλα προσφορά').label,'Ετοίμασε προσφορά');
  assert.equal(hint('Θέλει σε 3 μήνες SEO').action,'schedule');
  assert.equal(hint('Ζήτησε audit').label,'Ετοίμασε το audit');
  assert.equal(hint('Να κλείσουμε meet').action,'meet');
  assert.equal(hint('Κλείσε ραντεβού').action,'visit');
  assert.equal(hint('Ξαναπάρτον μεθαύριο στις 16:30').detail,'25/12/2026 · 16:30');
  assert.equal(hint('Μην τον καλέσεις ξανά').action,'notes');
  assert.equal(hint('Επόμενο: Συζήτηση για το budget').label,'Συζήτηση για το budget');
  assert.equal(hint('Ζήτησε προσφορά',{timer_started_at:iso(1000)}).label,'First Call');
});
test('VAT suggestion masks and prefills an unambiguous number, keeps an appointment and respects corrections',()=>{
  const notes=(...items)=>items.map(text=>({text,at:iso(-1000)}));
  for(const sample of ['Α.Φ.Μ. 123 456 789','ΑΦΜ: 123456789','VAT: EL123456789','AFM 123-456-789']){
    assert.equal(noteVat(notes(sample)),'123456789');
  }
  assert.equal(noteVat(notes('094259216')),'094259216');
  for(const sample of ['ΑΦΜ: 1234567890','ΑΦΜ: 000000000','τηλ: 094259216','2101234567','ΑΦΜ: 123456789 ή ΑΦΜ: 987654321'])
    assert.equal(noteVat(notes(sample)),undefined);
  assert.equal(noteVat(notes('Λάθος ΑΦΜ','ΑΦΜ: 123456789')),undefined);
  const lead={...fresh,notes:notes('Στοιχεία εταιρείας','ΑΦΜ: 123456789')};
  const action=leadNext(lead,[meet],now);
  assert.equal(action.next.label,'Κάν’ τον πελάτη');
  assert.equal(action.next.vat,'123456789');
  assert.equal(action.next.detail,'ΑΦΜ ••••••789');
  assert.equal(action.meeting.meet,meet.meet);
  assert.equal(leadNext({...lead,notes:notes('Μην τον ξαναπάρεις','ΑΦΜ: 123456789')},[],now).next.action,'notes');
  assert.equal(leadNext({...lead,client_id:'client'},[],now).next.action,'client');
  assert.equal(leadNext({...lead,status:'lost'},[],now).next.action,'none');
});
test('Calendar uses Athens time, prioritizes live and nearest appointments and handles missing confirmation',()=>{
  const past={...meet,starts:now-3600000,ends:now-300000};
  const visit={kind:'visit',starts:now+86400000,ends:now+90000000,location:'Αθήνα'};
  assert.equal(meetingTime(now),'23/12/2026 · 9 μμ');
  assert.equal(meetingTime(Date.parse('2027-07-14T21:15:00Z')),'15/07/2027 · 12:15 πμ');
  assert.equal(leadNext(fresh,[visit,past,meet],now).meeting,meet);
  assert.equal(leadNext(fresh,[visit,past],now).meeting,visit);
  assert.equal(leadNext(fresh,[meet],meet.ends).next.label,'Να κλείσεις Deal');
  assert.equal(leadNext(fresh,[{...past,stage:'Δεν προσήλθε'}],now).next.action,'meet');
  assert.equal(leadNext(fresh,[{...past,stage:'Ακυρώθηκε'}],now).next.label,'First Call');
  assert.equal(leadNext(fresh,[{...past,unconfirmed:true,ends:null}],now).next.label,'Επιβεβαίωσε τη συνάντηση');
  assert.equal(leadNext({...fresh,notes:[{text:'Θέλει προσφορά',at:iso(-100)}]},[past],now).next.label,'Ετοίμασε προσφορά');
  assert.equal(leadNext({...fresh,timer_started_at:iso(-200)},[past],now).next.label,'First Call');
});

test('Athens calendar covers six Monday weeks and releases both booking actions at the actual end',()=>{
  const days=monthGrid('2026-12');
  assert.equal(days.length,42);
  assert.equal(days[0],'2026-11-30');
  assert.equal(days[41],'2027-01-10');
  assert.equal(bookingUntil([meet],now),meet.ends);
  assert.equal(bookingUntil([meet],meet.ends),meet.ends);
  assert.equal(bookingUntil([{...meet,stage:'Ακυρώθηκε'}],now),now);
  const visit={kind:'visit',starts:now+3600000,ends:now+7200000,stage:'Ραντεβού'};
  assert.equal(bookingUntil([meet,visit],now),visit.ends);
  for(const [date,midnight] of [['2027-03-28','21:00'],['2027-10-31','22:00']]){
    const starts=Date.parse(date+'T09:00Z');
    assert.equal(bookingUntil([{...visit,starts,unconfirmed:true,ends:null}],starts),Date.parse(date+'T'+midnight+'Z'));
  }
});

import {noteAction,nextCall} from '../lib/city-note-actions.ts';
import {missedChannel,personalized,address} from '../lib/city-message-fields.ts';
test('Contacted instructions require an exact suffix, emails and follow-ups get useful hints',()=>{
 assert.equal(noteAction('κάλεσα --- NA ').command,'na');
 for(const s of ['--- blank','--- bl για παράδειγμα','--- ni?','"--- bl"','--- black','x---bl','---bl!'])assert.equal(noteAction(s).command,undefined);
 assert.ok(noteAction('Έστειλα email').emailed);
 assert.equal(noteAction('δεν έστειλα email').emailed,false);
 assert.equal(hint('Έστειλα email').label,'Follow-up email');
 assert.equal(hint('Περιμένω το λογότυπο --- wfa').detail,'Περιμένω το λογότυπο');
 assert.equal(hint('τιμές --- fu').label,'Follow-up');
 assert.equal(hint('--- wff').label,'Αναμονή για follow-up');
 assert.equal(hint('--- na',{callback:'2026-12-29T11:00'}).detail,'29/12/2026 · 11:00');
 assert.equal(hint('--- na',{callback:null}).action,'notes');
 assert.equal(hint('Έστειλα email · ΑΦΜ 123456789').action,'convert');
 assert.equal(nextCall('2027-01-01'),'2027-01-04T10:00');
 for(const p of ['6911111111','+30 691 111 1111','00306911111111'])assert.equal(missedChannel(p),'sms');
 for(const p of ['6173201024','+16173201024','2100000000',null])assert.equal(missedChannel(p),'email');
 assert.equal(address('email','a@example.test,b@example.test'),null);
 const d={channel:'email',subject:'{company}',body:'{name} / {όνομα} / {phone}'};
 const contact={name:'Niki',company:'Aster',phone:'69'};
 assert.deepEqual(personalized(d,contact),{subject:'Aster',body:'Niki / Niki / 69',parts:0});
});

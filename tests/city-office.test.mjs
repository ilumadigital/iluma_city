import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pricing, choices, response, rich, mailFor, defaultMail } from '../lib/city-offer-options.ts';
import { mobile, encoding, parseBulker, parseBalance, smsMessage, bulker } from '../lib/city-bulker.ts';
test('ΦΠΑ επί καθαρής αξίας', () => {
  assert.deepEqual(pricing([{ amount: '1000' }], '24'), { net: 100000n, vat: 24000n, total: 124000n });
  assert.equal(pricing([{ amount: '0,05' }], '10').vat, 1n);
  assert.throws(() => pricing([{ amount: '1000' }], '101'));
});
test('Επιλογές και ακριβής κατανομή λεπτών', () => {
  for (const [total, count] of [
    [0n, 1],
    [1n, 1],
    [49999n, 1],
    [50000n, 2],
    [149999n, 2],
    [150000n, 3],
    [299999n, 3],
    [300000n, 4],
    [499999n, 4],
    [500000n, 5],
    [500003n, 5],
    [999999999999999n, 5],
  ]) {
    const plans = choices(total);
    const allowed = [1, 2, 3, 4, 6].slice(0, count);
    assert.deepEqual(plans.map(p => p.length), allowed);
    for (const n of [1, 2, 3, 4, 5, 6, 7]) {
      const form = new FormData();
      form.set('count', String(n));
      if (!allowed.includes(n)) assert.throws(() => response(total, [], form));
      else assert.deepEqual(response(total, [], form).plan, plans.find(p => p.length === n));
    }
    for (const p of plans)
      assert.equal(
        p.reduce((s, i) => s + BigInt(i.amountCents), 0n),
        total,
      );
  }
  assert.deepEqual(
    choices(500000n).map((p) => p.map((i) => i.value)),
    [['100'], ['40', '60'], ['40', '30', '30'], ['30', '25', '25', '20'], ['20', '20', '15', '15', '15', '15']],
  );
});
test('Όροι, διακανονισμός και βασικό σχήμα', () => {
  const f = new FormData(),
    t = [{ required: true }, { required: false }];
  assert.throws(() => response(300001n, t, f));
  f.set('term0', 'yes');
  f.set('count', '4');
  assert.equal(response(300000n, t, f).plan.length, 4);
  f.set('count', '2');
  f.set('request', 'Πρόταση');
  assert.throws(() => response(300000n, t, f));
  assert.deepEqual(response(300001n, t, f).checked, [0]);
  assert.equal(response(300001n, t, f).plan.length, 2);
});
test('Ασφαλής μορφοποίηση και πραγματικό CTA', () => {
  const link = 'https://example.test/offers/signed';
  const mail = mailFor({ client: '<img onerror=alert()>', title: 'Εργασία', link }, defaultMail);
  assert.equal(mail.html.includes('<img onerror'), false);
  assert.match(mail.html,/ilumadigitalagencyblk.png/);
  assert.match(mail.html,/&lt;img onerror/);
  assert.ok(mail.html.includes('href="' + link + '"'));
  assert.equal(rich('**ok**'), '\x3cstrong>ok</strong>');
});
test('Η προεπισκόπηση ακολουθεί τα βήματα της προσφοράς και διατηρεί τον κοινό σχεδιασμό', () => {
  const mail = mailFor({
    client:'Customer',title:'Project',link:'https://example.test/offers/demo',expires_on:'2032-01-19',
    description:'Scope',items:[{label:'Development',cents:'100000'}],vat_cents:'24000',amount_cents:'124000',
    content:{intro:'Intro',rate:'24',sections:[{title:'Terms',body:'**Clause**',required:true}]}
  },{subject:'Offer',body:'Welcome'});
  for(const output of [mail.html,mail.text]){
    let pos=-1;
    for(const token of ['Project','Customer','19/01/2032','Welcome','Intro','Scope','Development','24%','Terms','Clause','https://example.test/offers/demo']){
      const next=output.indexOf(token,pos+1);
      assert.ok(next>pos,token);
      pos=next;
    }
  }
  assert.ok(mail.html.includes('<strong>Clause</strong>'));
  assert.ok(mail.html.includes('#D4FF00'));
});
test('GSM, Unicode, αριθμοί και τμήματα', () => {
  assert.equal(encoding('€'.repeat(80)).parts, 1);
  assert.equal(encoding('€'.repeat(81)).parts, 2);
  assert.equal(encoding('ά'.repeat(70)).parts, 1);
  assert.equal(encoding('ά'.repeat(71)).parts, 2);
  assert.equal(encoding('Γεια').coding, '1');
  assert.equal(mobile('00306912345678'), '306912345678');
  assert.equal(mobile('+44 7700900123'), '447700900123');
  assert.equal(mobile('6912345678'), '306912345678');
  assert.equal(mobile('69 1234 5678'), '306912345678');
  assert.equal(mobile('2101234567'), null);
  assert.equal(mobile('+30 2101234567'), null);
});
test('Υποβολή, σφάλματα και αναφορές παράδοσης', () => {
  assert.equal(parseBulker('OK;42;0.0040', '42').charge, '0.0040');
  for (const [code, state] of [
    ['1', 'Παραδόθηκε'],
    ['2', 'Δεν παραδόθηκε'],
    ['4', 'Ενδιάμεση κατάσταση'],
  ])
    assert.equal(parseBulker('OK;42;' + code + ';desc', '42', true).state, state);
  for (const s of ['', 'OK;43;0', 'ERROR: id is already used.;42;0'])
    assert.match(parseBulker(s, '42').state, /Αβέβαιο/);
  for (const s of ['from is invalid.', 'Invalid IP access.', 'insufficient balance.', 'to is invalid.'])
    assert.match(parseBulker('ERROR: ' + s + ';42;0', '42').state, /Σφάλμα/);
});

test('Ένα σύντομο link, προαιρετικά κεφαλαία και ολόκληρο μήνυμα 2 ή 3 SMS', () => {
  const short = 'https://city.iluma.gr/s/' + 'a'.repeat(22);
  const original = 'https://city.iluma.gr/offers/' + 'a'.repeat(80);
  for(const intro of ['Δείτε την προσφορά σας','Πληρωμή μέσω ILUMA']){
    const result = smsMessage(intro + ' {link} ' + original, short, original);
    assert.equal(result.parts, 1);
    assert.equal(result.text, intro + '\n' + short);
    assert.equal(result.problem, '');
  }
  for(const [length,parts] of [[23,1],[24,2],[87,2],[88,3],[98,3]]) {
    const body = 'ά'.repeat(length);
    const result = smsMessage(body,short,original);
    assert.equal(result.text, body+'\n'+short);
    assert.equal(result.parts,parts);
    assert.equal(result.problem,'');
    if(parts>1){
      assert.equal(result.suggestion.parts,1);
      assert.equal(smsMessage(result.suggestion.body,short,original).parts,1);
    }
  }
  assert.equal(smsMessage('TEST',short,original,false).text,'TEST');
  assert.ok(smsMessage('https://invalid.example/',short,original).problem);
  assert.equal(smsMessage('€'.repeat(57),short,original).parts,2);
  assert.equal(smsMessage('Έτοιμο 🌍',short,original).text,'Έτοιμο 🌍\n'+short);
});

test('SMS variables use current values before counting and keep a single link',()=>{
  const fields={name:'Niki',company:'ILUMA',phone:'69',title:'Project',amount:'1.860,00 €',due:'31/12/2026',installment:'Balance'};
  const link='https://city.example/s/abc';
  const rendered=smsMessage('{name} {company} {τίτλος} {δόση} {ποσό} {λήξη} {τηλέφωνο} {link}',link,'',true,fields);
  assert.equal(rendered.problem,'');
  assert.equal(rendered.text,'Niki ILUMA Project Balance 1.860,00 € 31/12/2026 69\n'+link);
  assert.equal(rendered.parts,encoding(rendered.text).parts);
  assert.ok(smsMessage('Paid {invalid}',link,'',true,fields).problem);
  assert.ok(smsMessage('{λήξη}',link,'',true,{...fields,due:''}).problem);
  assert.equal(smsMessage('{πελάτης}',link,'',false,fields).text,'Niki');
});

test('Bulker αναγνωρίζει σφάλματα προφίλ και κλειδιού χωρίς να διαρρέει την απάντηση ή να ανοίγει νέα αποστολή', () => {
  const pid = parseBalance('ERROR: pid is invalid.;0');
  assert.equal(pid.balance, null);
  assert.match(pid.message, /προφίλ/);
  const invalid = 'Σφάλμα: Μη έγκυρο Auth Key.;0';
  assert.match(parseBalance(invalid).message, /κλειδί/);
  assert.match(parseBalance('Σφάλμα: Το Auth Key είναι κενό.;0').message, /κλειδί/);
  assert.doesNotMatch(parseBalance('ERROR: unknown private issue;0').message, /private/);
  const lookup = parseBulker(invalid, '42', true);
  assert.match(lookup.lookupError, /κλειδί/);
  assert.equal(lookup.state,'Αβέβαιο αποτέλεσμα');
  assert.equal(parseBulker('ERROR: id is null.;0;0', '42', true).state, 'Αβέβαιο αποτέλεσμα');
});

test('Προεπιλεγμένο προφίλ Bulker σε υπόλοιπο, SMS και DLR χωρίς παράμετρο pid', async (t) => {
  const calls = [];
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    const params = new URLSearchParams(options.body);
    calls.push({url:new URL(url),params,method:options.method,redirect:options.redirect});
    if (params.has('pid')) return new Response('ERROR: pid is invalid.;0');
    if (url.endsWith('balance.php')) return new Response('OK;13.25');
    if (url.endsWith('dlr.php')) return new Response('OK;42;1;delivered');
    return new Response('OK;42;0.03');
  });
  const auth_key='fake-test-only';
  const text='Τιμή 10€\nhttps://city.iluma.gr/s/example';
  const legacy = {auth_key:' '+auth_key+' ', id:'42', from:'OTHER', pid:'7168', to:'306900000000', coding:'1', text};
  assert.equal(parseBulker(await bulker('sms',legacy),'42').charge,'0.03');
  assert.equal(parseBulker(await bulker('dlr',legacy),'42',true).state,'Παραδόθηκε');
  assert.equal(parseBalance(await bulker('balance',legacy)).balance,'13.25');
  assert.deepEqual(calls.map(c=>[...c.params.keys()].sort()), [
    ['auth_key','coding','from','id','text','to'], ['auth_key','id'], ['auth_key']
  ]);
  assert.equal(calls[0].url.search,'?use_blacklist=1');
  assert.equal(calls[1].url.search+calls[2].url.search,'');
  assert.deepEqual(calls.map(c=>c.url.pathname),['/http/sms.php','/http/dlr.php','/http/balance.php']);
  for(const c of calls){
    assert.equal(c.url.origin,'https://api.bulker.gr');
    assert.equal(c.url.href.includes(auth_key),false);
    assert.equal(c.method,'POST');
    assert.equal(c.redirect,'error');
    assert.equal(c.params.get('auth_key'),auth_key);
    assert.equal(c.params.has('pid'),false);
  }
  assert.equal(calls[0].params.get('from'),'ILUMA');
  assert.equal(calls[0].params.get('text'),text);
  assert.equal(calls[0].params.get('to'),'306900000000');
  assert.equal(calls[1].params.get('id'),'42');
  assert.equal(parseBalance('OK;13.25\r\n').balance,'13.25');
  assert.equal(parseBalance('unknown').balance,null);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pricing, choices, response, rich, mailFor, defaultMail } from '../lib/city-offer-options.ts';
import { mobile, encoding, parseBulker } from '../lib/city-bulker.ts';
test('ΦΠΑ επί καθαρής αξίας', () => {
  assert.deepEqual(pricing([{ amount: '1000' }], '24'), { net: 100000n, vat: 24000n, total: 124000n });
  assert.equal(pricing([{ amount: '0,05' }], '10').vat, 1n);
  assert.throws(() => pricing([{ amount: '1000' }], '101'));
});
test('Επιλογές και ακριβής κατανομή λεπτών', () => {
  for (const [total, count] of [
    [1n, 1],
    [2n, 2],
    [99999n, 2],
    [100000n, 2],
    [100001n, 3],
    [300000n, 3],
    [300001n, 4],
    [999999999999999n, 4],
  ]) {
    const plans = choices(total);
    assert.equal(plans.length, count);
    for (const p of plans)
      assert.equal(
        p.reduce((s, i) => s + BigInt(i.amountCents), 0n),
        total,
      );
  }
  assert.deepEqual(
    choices(300001n).map((p) => p.map((i) => i.value)),
    [['100'], ['40', '60'], ['30', '30', '40'], ['30', '20', '20', '30']],
  );
});
test('Όροι, διακανονισμός και βασικό σχήμα', () => {
  const f = new FormData(),
    t = [{ required: true }, { required: false }];
  assert.throws(() => response(300001n, t, f));
  f.set('term0', 'yes');
  f.set('count', '4');
  assert.throws(() => response(300000n, t, f));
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
  assert.equal(mobile('6912345678'), null);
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

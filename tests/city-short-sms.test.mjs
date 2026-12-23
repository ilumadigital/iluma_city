import test from 'node:test';
import assert from 'node:assert/strict';
import { compactGreek, encoding, smsMessage, smsMeter } from '../lib/city-bulker.ts';
import { personalized, missedText } from '../lib/city-message-fields.ts';
import { planPublicLink, publicDestination, saveMessageLinks, shortenPublicLinks } from '../lib/city-public-sms.ts';

const config = { org: 'test', key: Buffer.alloc(32, 1), origin: new URL('https://city.iluma.gr') };
const url = 'https://iluma.gr/contact/?service=custom%20website&service=seo&ref=Demo&utm_source=Greg&utm_medium=one&utm_campaign=test&utm_content=hello%2Btest';
const db = { query: async () => ({rows:[]}) };

test('Bulker counts final GSM payloads with variables, extended characters and multipart boundaries', () => {
  for (const [size, count] of [[0,0],[159,1],[160,1],[161,2],[306,2],[307,3]]) {
    assert.equal(encoding('A'.repeat(size)).parts, count);
  }
  assert.equal(encoding('€'.repeat(80)).parts, 1);
  assert.equal(encoding('€'.repeat(81)).parts, 2);
  assert.equal(encoding('ά'.repeat(71)).parts, 2);
  assert.equal(encoding('🌐'.repeat(36)).parts, 2);
  assert.match(smsMeter('a'.repeat(160)), /160 \/ 160/);
  const sms = personalized({body: missedText.sms, channel:'sms',compact:true}, {name:'Νίκη'});
  assert.equal(encoding(sms.body).coding, '0');
  assert.match(sms.body,/2110086295 - iluma\.gr/);
  assert.equal(compactGreek('«Καλώς» – ' + url), '"KAΛΩΣ" - ' + url);
  assert.equal(encoding(compactGreek('ΆΈΉΊΌΎΏάέήίόύώϊϋΐΰς')).coding,'0');
});

test('one financial link and the exact message fit 160 GSM slots without truncation', () => {
  for (const path of ['offer','p']) {
    const short = 'https://city.iluma.gr/' + path + '/aBcDEfGh12345678iklmnQ';
    const displayed = short.slice(8);
    const fit = 'α'.repeat(159 - displayed.length);
    const result = smsMessage(fit + ' {link}',short,'',true,{},true);
    assert.equal(result.text,'A'.repeat(fit.length) + '\n' + displayed);
    assert.equal(result.parts,1);
    assert.equal(result.length,160);
    assert.equal(smsMessage(fit + 'α',short,'',true,{},true).parts,2);
  }
});

test('public invite keeps services and UTM, preserves punctuation and never shortens a foreign host', async t => {
  t.mock.method(globalThis,'fetch',async (request, init)=>{
    assert.equal(request,'https://iluma.gr/Ilm0Gr');
    assert.equal(init.redirect,'manual');
    return new Response(null,{status:302, headers:{location:'https://city.iluma.gr/s/Ilm0Gr'}});
  });
  const planned = new Map();
  const result = await shortenPublicLinks(db,config,'TEST (' + url + '), ' + url + '!',planned);
  assert.match(result,/^TEST \(iluma\.gr\/([A-Za-z0-9]{6})\), iluma\.gr\/\1!$/);
  assert.equal(planned.size,1);
  assert.deepEqual([...planned.values()],[url]);
  for (const link of ['city.iluma.gr/s/Ab0eFt', 'city.iluma.gr/offer/' + 'a'.repeat(22), 'iluma.gr/LhJ7st']) {
    assert.equal(await shortenPublicLinks(db,config,'https://' + link,new Map()),link);
  }
  const destinations=['https://iluma.gr@outside.test/contact/','https://outside.test/iluma.gr/contact/',
    'https://outside.test/?next=' + url,'https://iluma.gr/wp-login.php?key=a','https://iluma.gr/contact/?token=test',
    'https://sub.iluma.gr/contact/','https://iluma.gr.outside.test/a','https://city.iluma.gr/pay/abc','http://iluma.gr/contact/'];
  for (const item of destinations) {
    assert.equal(publicDestination(item),null);
    assert.equal(await shortenPublicLinks(db,config,item,new Map()),item);
  }
});

test('fallback when vanity domain is unavailable, no remapping on a collision', async () => {
  const local = { ...config, origin:new URL('https://stage.example.test') };
  const links = new Map();
  const first = await planPublicLink(db, local, url, links);
  assert.match(first.url,/^https:\/\/stage\.example\.test\/s\/[a-zA-Z0-9]{6}$/);
  const conflict = {query: async (_,args)=>({rows:args[1]===first.code ? [{url:'other'}]:[]})};
  const next = await planPublicLink(conflict, local, url,new Map());
  assert.notEqual(next.code,first.code);
  await assert.rejects(saveMessageLinks({query:async()=>({rowCount:0})},'test',links),/conflict/);
});

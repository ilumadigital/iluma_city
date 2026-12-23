import test from 'node:test';
import assert from 'node:assert/strict';
import { invitationUrl, invitationServices } from '../lib/city-lead-invitation.ts';

test('lead invitation matches the campaign URL, including escaped spaces', () => {
  assert.equal(invitationUrl(['custom website'], {
    utm_source: 'greglef', utm_medium: 'demo-marketing', utm_campaign: 'iluma_leads',
    utm_content: 'iliadis-demo', ref: 'mockup-demo-iliadis',
  }), 'https://iluma.gr/contact/?service=custom%20website&ref=mockup-demo-iliadis&utm_source=greglef&utm_medium=demo-marketing&utm_campaign=iluma_leads&utm_content=iliadis-demo');
});

test('one parameter per distinct service and no empty tracking values', () => {
  const values = invitationServices.flatMap(group => group.map(([id]) => id));
  assert.equal(new Set(values).size, values.length);
  assert.equal(invitationUrl(['custom website', 'seo', 'seo'], { ref: ' ', utm_campaign: ' iluma_leads ' }),
    'https://iluma.gr/contact/?service=custom%20website&service=seo&utm_campaign=iluma_leads');
  assert.equal(invitationUrl(['  '], { utm_source: 'test' }), '');
});

test('invitation values never modify the contact endpoint or introduce extra keys', () => {
  const ref = 'Δείγμα + A&B?x=#2&service=seo';
  const url = new URL(invitationUrl(['eshop'], { ref, utm_content: '100% έτοιμο' }));
  assert.equal(url.origin + url.pathname, 'https://iluma.gr/contact/');
  assert.equal(url.hash, '');
  assert.deepEqual([...url.searchParams], [['service', 'eshop'], ['ref', ref], ['utm_content', '100% έτοιμο']]);
});

test('contact picker preserves the preselected category and applies additional specializations once', async () => {
  const { readFile } = await import('node:fs/promises');
  const { runInNewContext } = await import('node:vm');
  const script = await readFile(new URL('../integrations/iluma-contact/lead-invitation.js', import.meta.url), 'utf8');
  const changed = [];
  function row(value, checked, choices = []) {
    const input = { value, checked, click() { this.checked = !this.checked; changed.push(value); } };
    const select = choices.length && {
      options: choices.map(value => ({ value })), value: choices[0],
      dispatchEvent(event) { changed.push([event.type, this.value]); },
    };
    return { querySelector: key => key === 'select' ? select : input };
  }
  const rows = [
    row('SEO_GEO_AI', true, ['seo', 'geo']),
    row('Website_Development', false, ['web-development', 'custom-website']),
    row('Cloud_Hosting', false), row('Radio_Ads', false),
  ];
  const document = { readyState: 'complete', querySelectorAll: () => rows };
  const apply = search => runInNewContext(script, { document, location: { search }, URLSearchParams, Event });
  apply('?utm_campaign=seo');
  apply('?service=unrecognized');
  assert.deepEqual(changed, []);
  const search = new URL(invitationUrl(['custom website', 'cloud-hosting', 'seo'], {})).search;
  apply(search);
  apply(search);
  assert.deepEqual(changed, ['Website_Development', ['change', 'custom-website'], 'Cloud_Hosting']);
});

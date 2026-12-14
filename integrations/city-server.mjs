// Server-only. Use a distinct signing secret per integration. Never trust a browser-supplied account reference.
import { createHmac } from 'node:crypto';
async function post(path, payload, key, send) {
  if (!key || !/^[a-f0-9]{64}$/i.test(key)) throw Error('Missing CITY integration configuration');
  const body = JSON.stringify(payload),
    timestamp = String(Math.floor(Date.now() / 1000));
  const signature = createHmac('sha256', Buffer.from(key, 'hex'))
    .update('POST\n' + path + '\n' + timestamp + '\n' + body)
    .digest('hex');
  const response = await send('https://city.iluma.gr' + path, {
    method: 'POST',
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(10000),
    headers: {
      'Content-Type': 'application/json',
      'x-city-timestamp': timestamp,
      'x-city-signature': 'v1=' + signature,
    },
    body,
  });
  if (!response.ok) throw Error('CITY returned HTTP ' + response.status);
  return response.json();
}
export function submitWebsiteLead(validatedForm, send = fetch) {
  if (!validatedForm?.submissionId) throw Error('Reuse the website submission ID for retries');
  return post(
    '/api/v1/integrations/website/leads',
    validatedForm,
    process.env.CITY_WEBSITE_LEAD_SECRET,
    send,
  );
}
export function readBackstageSummary(authorizedCustomer, send = fetch) {
  if (!authorizedCustomer?.backstage_reference) throw Error('Missing account mapping');
  return post(
    '/api/v1/backstage/summary',
    { reference: authorizedCustomer.backstage_reference },
    process.env.CITY_BACKSTAGE_SECRET,
    send,
  );
}

// Never cache authenticated HTML, API responses, offers or payment links.
self.addEventListener('install', (event) => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('push', (event) => {
  let msg = {};
  try {
    msg = event.data.json() || {};
  } catch {}
  event.waitUntil(
    self.registration.showNotification(msg.title || 'ILUMA CRM', {
      body: msg.body || 'Υπάρχει νέα ενημέρωση.',
      tag: msg.tag,
      icon: '/city-icon/192?v=3',
      data: { path: msg.path },
    }),
  );
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const path = event.notification.data?.path;
  const allowed =
    [
      '/leads',
      '/clients',
      '/bank-transfers',
      '/projects',
      '/invoices',
      '/calendar',
      '/to-do',
      '/settings?push=1',
      '/proposals',
    ].includes(path) ||
    (typeof path === 'string' &&
      /^\/(?:clients\/|proposals#offer-|leads\?focus=)[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(path));
  const url = new URL(allowed ? path : '/home', self.location.origin);
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const match = windows.find((c) => c.url === url.href);
      if (match) return match.focus();
      return self.clients.openWindow(url.href);
    })(),
  );
});
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (
    req.mode !== 'navigate' ||
    req.method !== 'GET' ||
    !/^\/(home|leads|clients|projects|to-do|invoices|settings|proposals|bank-transfers|monthly|renewals|year|remaining|ideas|vat-lookup|board|calendar|messages)(\/|$)/.test(
      new URL(req.url).pathname,
    )
  )
    return;
  event.respondWith(
    fetch(req).catch(
      () =>
        new Response(
          '<!doctype html><html lang="el"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>ILUMA CRM</title><body style="font:17px system-ui;color:#172444;padding:12vw"><img src="/iluma-city-wh.webp" alt="ILUMA CRM" width="150" height="45"><h1>Χωρίς σύνδεση</h1><p>Έλεγξε το δίκτυο για να δεις τα πιο πρόσφατα δεδομένα.</p><a href="">Νέα προσπάθεια</a></body></html>',
          { headers: { 'Content-Type': 'text/html;charset=utf-8', 'Cache-Control': 'no-store' } },
        ),
    ),
  );
});

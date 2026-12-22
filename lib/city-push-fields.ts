export const alerts = {
  lead: ['Νέο lead', 'Καταχωρίστηκε νέα επαφή.', '/leads'],
  orange: ['Lead · 8 ώρες', 'Το χρονόμετρο έγινε πορτοκαλί.', '/leads'],
  red: ['Lead · 2 ώρες', 'Το χρονόμετρο έγινε κόκκινο.', '/leads'],
  deposit: ['Νέα κατάθεση', 'Υπάρχει κατάθεση προς έλεγχο.', '/bank-transfers'],
  payment: ['Νέα πληρωμή', 'Καταχωρίστηκε είσπραξη.', '/projects'],
  receipt: ['Νέα είσπραξη', 'Καταχωρίστηκε πληρωμή παραστατικού.', '/invoices'],
  invoice: ['Εκκρεμεί τιμολόγηση', 'Η εργασία παραμένει στο «Εκκρεμεί».', '/to-do'],
  test: ['ILUMA CITY', 'Οι ειδοποιήσεις λειτουργούν σε αυτή τη συσκευή.', '/settings?push=1'],
} as const;
export type PushKind = keyof typeof alerts;
export function subscription(value: unknown) {
  const s = value as { endpoint?: unknown; keys?: { auth?: unknown; p256dh?: unknown } };
  if (
    typeof s?.endpoint !== 'string' ||
    s.endpoint.length > 2048 ||
    !s.keys ||
    typeof s.keys.p256dh !== 'string' ||
    typeof s.keys.auth !== 'string' ||
    !/^[A-Za-z0-9_-]{87}=?$/.test(s.keys.p256dh) ||
    !/^[A-Za-z0-9_-]{22}(?:==)?$/.test(s.keys.auth)
  )
    return null;
  let url: URL;
  try {
    url = new URL(s.endpoint);
  } catch {
    return null;
  }
  if (
    url.protocol !== 'https:' ||
    url.port ||
    url.username ||
    url.password ||
    url.hash ||
    url.pathname === '/' ||
    !/^(?:fcm\.googleapis\.com|(?:[a-z0-9-]+\.)*push\.apple\.com|updates\.push\.services\.mozilla\.com|(?:[a-z0-9-]+\.)+notify\.windows\.com)$/.test(
      url.hostname,
    )
  )
    return null;
  return { endpoint: url.href, keys: { auth: s.keys.auth, p256dh: s.keys.p256dh } };
}

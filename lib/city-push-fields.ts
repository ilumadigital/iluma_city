import { statementMoney } from './city-client-statement.ts';

export type PushKind =
  'lead' | 'callback' | 'orange' | 'red' | 'converted' | 'offer' | 'deposit' | 'payment' | 'receipt' | 'invoice' | 'income' | 'agenda' | 'event' | 'test';

export type PushFacts = {
  eventTitle?: string;
  eventTime?: string;
  eventCount?: string;
  invoiceNumber?: string;
  invoiceMark?: string;
  leadId?:string;
  callbackTime?:string;
  callbackPhone?:string;
  leadName?: string | null;
  service?: string | null;
  followup?: boolean;
  company?: string | null;
  clientId?: string;
  offerId?: string;
  offerTitle?: string;
  project?: string | null;
  amountCents?: string | null;
  currency?: 'EUR' | 'GBP' | 'USD';
  method?: 'bank_transfer' | 'other' | 'cash';
  nexi?: boolean;
};

// Only the selected public-facing labels belong on a lock screen. Never include a
// raw submission, internal note, transaction reference or contact details as fallback.
function label(value?: string | null) {
  const clean = (value || '').replace(/[\s\p{Cc}\u202a-\u202e\u2066-\u2069]+/gu, ' ').trim();
  const chars = Array.from(clean);
  return chars.length > 72 ? chars.slice(0, 71).join('').trimEnd() + '…' : clean;
}

export function pushFields(facts: PushFacts) {
  const company = label(facts.company);
  const name = label(facts.leadName) || company;
  const service = label(facts.service);
  const project = label(facts.project);
  const amount = facts.amountCents
    ? statementMoney(BigInt(facts.amountCents), facts.currency).replace(/[\u00a0\u202f]/g, ' ')
    : '';
  return { συμβάν: label(facts.eventTitle), πλήθος: label(facts.eventCount),
    παραστατικό: label(facts.invoiceNumber), ΜΑΡΚ: label(facts.invoiceMark),
    ώρα: label(facts.eventTime ?? facts.callbackTime), τηλέφωνο:label(facts.callbackPhone), όνομα: name, εταιρεία: company, υπηρεσία: service, έργο: project, ποσό: amount, προσφορά: label(facts.offerTitle) };
}

export function pushMessage(kind: PushKind, facts: PushFacts = {}, fields = pushFields(facts)) {
  const { όνομα: name, εταιρεία: company, υπηρεσία: service, έργο: project, ποσό: amount, προσφορά: offer } = fields;
  const subject = company || 'Ο πελάτης';
  const payment = (amount ? ' ' + amount : '') + (project ? ' για το έργο «' + project + '»' : '');
  const join = (...parts: string[]) => parts.filter(Boolean).join(' · ');
  function message(title: string, body: string, path: string) {
    return { title, body, path };
  }
  switch (kind) {
    case 'agenda':
      return message('Το πρόγραμμά σου σήμερα', 'Συμβάντα στο ημερολόγιο · ' + fields.πλήθος, '/calendar');
    case 'event':
      return message(join('Σε 30 λεπτά', fields.ώρα), fields.συμβάν || 'Άνοιξε το ημερολόγιο.', '/calendar');
    case 'income':
      return message(join('Νέο τιμολόγιο εσόδων', fields.παραστατικό),
        join(company, amount) || 'Άνοιξε τα παραστατικά myDATA.', '/invoices');
    case 'callback':
      return message(join('Επανάκληση',name),join(fields.ώρα,'Κάλεσε τώρα από την καρτέλα του lead.'),facts.leadId?'/leads?focus='+facts.leadId:'/leads');
    case 'lead':
      if (facts.followup)
        return message(
          join('Επικοινωνία', name, service),
          'Το lead επέστρεψε στα νέα. Άνοιξε τις σημειώσεις του.',
          '/leads',
        );
      return message(
        join('Νέο Lead', name) + (service ? (name ? ' θέλει ' : ' · ') + service : ''),
        company && company !== name ? company : 'Καταχωρίστηκε νέα επαφή.',
        '/leads',
      );
    case 'orange':
    case 'red':
      return message(
        join(name || 'Lead', kind === 'orange' ? 'Έως 8 ώρες για απάντηση' : 'Έως 2 ώρες για απάντηση'),
        service || (kind === 'orange' ? 'Το χρονόμετρο έγινε πορτοκαλί.' : 'Το χρονόμετρο έγινε κόκκινο.'),
        '/leads',
      );
    case 'converted':
      return message(
        (name ? 'Το Lead ' + name : 'Το Lead') +
          ' έγινε πελάτης' +
          (company && name !== company ? ' · ' + company : '') +
          '.',
        'Άνοιξε την καρτέλα του πελάτη.',
        facts.clientId ? '/clients/' + facts.clientId : '/clients',
      );
    case 'offer': {
      return message(
        'Η προσφορά' + (offer ? ' «' + offer + '»' : '') + ' έγινε δεκτή.',
        company || 'Άνοιξε την προσφορά.',
        facts.offerId ? '/proposals#offer-' + facts.offerId : '/proposals',
      );
    }
    case 'deposit':
      return message(
        subject + ' δήλωσε κατάθεση' + payment + '.',
        'Η κατάθεση περιμένει έλεγχο.',
        '/bank-transfers',
      );
    case 'payment':
      if (facts.method === 'bank_transfer')
        return message(subject + ' έκανε κατάθεση' + payment + '.', 'Η κατάθεση καταχωρίστηκε.', '/projects');
      return message(
        subject +
          ' έκανε πληρωμή' +
          (facts.nexi ? ' μέσω Nexi' : facts.method === 'cash' ? ' με μετρητά' : '') +
          payment +
          '.',
        'Η πληρωμή καταχωρίστηκε.',
        '/projects',
      );
    case 'receipt':
      return message(
        join('Είσπραξη παραστατικού', company, amount),
        'Η είσπραξη καταχωρίστηκε.',
        '/invoices',
      );
    case 'invoice':
      return message(
        join('To Do', 'Στείλε τιμολόγιο', company, amount),
        'Η εργασία παραμένει στο «Εκκρεμεί».',
        '/to-do',
      );
    case 'test':
      return message('ILUMA CRM', 'Οι ειδοποιήσεις λειτουργούν κανονικά.', '/settings?push=1');
  }
}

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

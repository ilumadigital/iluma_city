import { pushFields, pushMessage, type PushFacts, type PushKind } from './city-push-fields.ts';

type Field = keyof ReturnType<typeof pushFields>;
type Scenario = {
  key: string;
  kind: PushKind;
  group: string;
  label: string;
  fields: readonly Field[];
  sample: PushFacts;
};

const lead = { leadName: 'Μαρία Παππά', company: 'Aster Studio', service: 'SEO' };
const sale = { company: 'Aster Studio', amountCents: '74400', project: 'Νέο e-shop' };
const contact = ['όνομα', 'εταιρεία', 'υπηρεσία'] as const;
const payment = ['εταιρεία', 'ποσό', 'έργο'] as const;
export const scenarios = [
  { key: 'lead', kind: 'lead', group: 'Leads', label: 'Νέο lead', fields: contact, sample: lead },
  { key: 'followup', kind: 'lead', group: 'Leads', label: 'Επιστροφή μελλοντικού lead', fields: contact, sample: { ...lead, followup: true } },
  { key:'callback',kind:'callback',group:'Leads',label:'Επανάκληση · στην ώρα του Calendar',fields:['όνομα','εταιρεία','ώρα','τηλέφωνο'],sample:{...lead,leadId:'00000000-0000-4000-8000-000000000001',callbackTime:'10:00',callbackPhone:'69XXXXXXXX'} },
  { key: 'orange', kind: 'orange', group: 'Leads', label: 'Πορτοκαλί χρονόμετρο · 8 ώρες', fields: contact, sample: lead },
  { key: 'red', kind: 'red', group: 'Leads', label: 'Κόκκινο χρονόμετρο · 2 ώρες', fields: contact, sample: lead },
  { key: 'converted', kind: 'converted', group: 'Leads', label: 'Μετατροπή σε πελάτη', fields: ['όνομα', 'εταιρεία'], sample: lead },
  { key: 'agenda', kind: 'agenda', group: 'Ημερολόγιο', label: 'Πρόγραμμα ημέρας · 10:00',
    fields: ['πλήθος'], sample: { eventCount: '3' } },
  { key: 'event', kind: 'event', group: 'Ημερολόγιο', label: 'Υπενθύμιση · 30 λεπτά πριν',
    fields: ['συμβάν', 'ώρα'], sample: { eventTitle: 'Συνάντηση με Aster Studio', eventTime: '12:30' } },
  { key: 'income', kind: 'income', group: 'myDATA', label: 'Νέο τιμολόγιο εσόδων · μία φορά ανά ΜΑΡΚ',
    fields: ['εταιρεία', 'παραστατικό', 'ΜΑΡΚ', 'ποσό'],
    sample: { ...sale, invoiceNumber: 'Α / 42', invoiceMark: '400000000000042' } },
  { key: 'offer', kind: 'offer', group: 'Προσφορές', label: 'Αποδοχή προσφοράς', fields: ['προσφορά', 'εταιρεία'], sample: { company: sale.company, offerTitle: sale.project } },
  { key: 'deposit', kind: 'deposit', group: 'Εισπράξεις', label: 'Καταθετήριο προς έλεγχο', fields: payment, sample: sale },
  { key: 'bank', kind: 'payment', group: 'Εισπράξεις', label: 'Καταχώριση τραπεζικής κατάθεσης', fields: payment, sample: { ...sale, method: 'bank_transfer' } },
  { key: 'nexi', kind: 'payment', group: 'Εισπράξεις', label: 'Πληρωμή μέσω Nexi', fields: payment, sample: { ...sale, method: 'other', nexi: true } },
  { key: 'cash', kind: 'payment', group: 'Εισπράξεις', label: 'Πληρωμή με μετρητά', fields: payment, sample: { ...sale, method: 'cash' } },
  { key: 'other', kind: 'payment', group: 'Εισπράξεις', label: 'Άλλη πληρωμή', fields: payment, sample: { ...sale, method: 'other' } },
  { key: 'receipt', kind: 'receipt', group: 'Εισπράξεις', label: 'Είσπραξη παραστατικού', fields: ['εταιρεία', 'ποσό'], sample: sale },
  { key: 'invoice', kind: 'invoice', group: 'To Do', label: 'Εκκρεμές τιμολόγιο · καθημερινά', fields: ['εταιρεία', 'ποσό'], sample: sale },
  { key: 'test', kind: 'test', group: 'Συσκευή', label: 'Δοκιμαστική ειδοποίηση', fields: [], sample: {} },
] as const satisfies readonly Scenario[];

export type TemplateKey = (typeof scenarios)[number]['key'];
export type PushTemplate = {
  key: TemplateKey;
  title: string;
  body: string;
  enabled: boolean;
  version: number;
};
export const limits = { title: 140, body: 280 };
const markers = {
  συμβάν: '{συμβάν}', πλήθος: '{πλήθος}', παραστατικό: '{παραστατικό}', ΜΑΡΚ: '{ΜΑΡΚ}',
  ώρα:'{ώρα}',τηλέφωνο:'{τηλέφωνο}',όνομα: '{όνομα}', εταιρεία: '{εταιρεία}', υπηρεσία: '{υπηρεσία}',
  έργο: '{έργο}', ποσό: '{ποσό}', προσφορά: '{προσφορά}',
};

export function templateKey(kind: PushKind, facts: PushFacts): TemplateKey {
  if (kind === 'lead' && facts.followup) return 'followup';
  if (kind !== 'payment') return kind;
  if (facts.method === 'bank_transfer') return 'bank';
  if (facts.nexi) return 'nexi';
  return facts.method === 'cash' ? 'cash' : 'other';
}

export function standardTemplate(key: TemplateKey): PushTemplate {
  const item = scenarios.find(s => s.key === key)!;
  // Derive editable defaults from the original copy, keeping its optional-field grammar.
  const { title, body } = pushMessage(item.kind, item.sample, markers);
  return { key, title, body, enabled: true, version: 0 };
}

export function templateIssue(value: PushTemplate): string {
  const item: Scenario | undefined = scenarios.find(s => s.key === value?.key);
  if (!item || typeof value.enabled !== 'boolean' || (item.key === 'test' && !value.enabled)
    || !Number.isSafeInteger(value.version) || value.version < 0 || value.version > 2147483646)
    return 'Η επιλογή ειδοποίησης δεν είναι έγκυρη.';
  for (const part of ['title', 'body'] as const) {
    const input = value[part];
    if (typeof input !== 'string' || !input.trim()) return 'Συμπλήρωσε τον τίτλο και το κείμενο.';
    if (input.length > limits[part]) return 'Ξεπέρασες το όριο χαρακτήρων.';
    if (/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(input))
      return 'Το μήνυμα περιέχει μη επιτρεπτούς χαρακτήρες.';
    const rest = input.replace(/\{([^{}]+)\}/gu, (token, field: Field) => item.fields.includes(field) ? '' : token);
    if (/[{}]/.test(rest)) return 'Χρησιμοποίησε μόνο τα διαθέσιμα πεδία αυτής της ειδοποίησης.';
  }
  return '';
}

export function renderPush(kind: PushKind, facts: PushFacts, template?: PushTemplate) {
  const fields = pushFields(facts);
  const original = pushMessage(kind, facts, fields);
  if (!template || template.key !== templateKey(kind, facts)) return original;
  if (!template.enabled) return null;
  const defaults = standardTemplate(template.key);
  const expand = (part: 'title' | 'body') => {
    if (template[part] === defaults[part]) return original[part];
    // Single pass: inserted customer labels are data, never another template.
    const value = template[part].trim().replace(/\{([^{}]+)\}/gu, (_, field: Field) =>
      Object.hasOwn(fields, field) && fields[field] ? fields[field] : '—');
    const chars = Array.from(value);
    return chars.length <= limits[part] ? value : chars.slice(0, limits[part] - 1).join('').trimEnd() + '…';
  };
  return { title: expand('title'), body: expand('body'), path: original.path };
}

export function samplePush(template: PushTemplate) {
  const item = scenarios.find(s => s.key === template.key)!;
  return renderPush(item.kind, item.sample, { ...template, enabled: true })!;
}

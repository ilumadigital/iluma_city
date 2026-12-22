import { renderBrandedFinancialEmail } from './city-financial-email-template.ts';
import { financialAmount, financialText, installmentPlan, FinancialInputError, vatForAmount } from './city-financial-fields.ts';
export type Term = { title: string; body: string; required: boolean };
// The sandboxed preview uses the same agency mark without contacting a remote image host.
export function mailPreviewHtml(html: string) {
  return html.replace('src="https://iluma.gr/assets/images/ilumadigitalagencyblk.png"', 'src="/iluma-agency.png"');
}
export const defaultMail = {
  subject: 'ILUMA · {τίτλος}',
  body: 'Καλησπέρα {πελάτης},\n\nΔείτε την προσφορά **{τίτλος}** και επιλέξτε τον τρόπο πληρωμής που σας εξυπηρετεί.',
};
export function pricing(rows: { amount: string }[], rate: string) {
  const net = rows.reduce((n, r) => n + financialAmount(r.amount, 'Υπηρεσία'), BigInt(0));
  const { vat } = vatForAmount(net,rate);
  return { net, vat, total: net + vat };
}
export function terms(raw: unknown): Term[] {
  if (!Array.isArray(raw) || raw.length > 12) throw new FinancialInputError('Έως 12 κατηγορίες όρων.');
  return raw.map((t) => ({
    title: financialText(t?.title, 100, 'Κατηγορία', true),
    body: financialText(t?.body, 3000, 'Όροι', true),
    required: t?.required !== false,
  }));
}
// Minimum offer totals include VAT and are expressed in euro cents.
const offerPlans = [
  { minimum: 0, percentages: [100] },
  { minimum: 50_000, percentages: [40, 60] },
  { minimum: 150_000, percentages: [40, 30, 30] },
  { minimum: 300_000, percentages: [30, 25, 25, 20] },
  { minimum: 500_000, percentages: [20, 20, 15, 15, 15, 15] },
];

export function choices(total: bigint) {
  return offerPlans
    .filter(({ minimum }) => total >= minimum)
    .map(({ percentages: p }) =>
      installmentPlan(
        total,
        p.length === 1
          ? []
          : p.map((v, i) => ({
              label: i ? 'Δόση ' + (i + 1) : 'Προκαταβολή',
              basis: 'percent',
              value: String(v),
            })),
      ),
    );
}
export function response(total: bigint, sections: Term[], form?: FormData) {
  const checked = sections.map((_, i) => i).filter((i) => form?.get('term' + i) === 'yes');
  if (sections.some((t, i) => t.required && !checked.includes(i)))
    throw new FinancialInputError('Επιλέξτε κάθε υποχρεωτική κατηγορία όρων.');
  const plan = choices(total).find((p) => String(p.length) === (form?.get('count') ?? '1'));
  const request = financialText(form?.get('request'), 600, 'Ειδικό αίτημα');
  if (!plan || (request && total <= 300000)) throw new FinancialInputError('Μη διαθέσιμο πλάνο πληρωμής.');
  return { checked, plan, request };
}
export function rich(text: string) {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    .replaceAll('\n', '<br>');
}
export type OfferMailData = {
  client: string;
  title: string;
  link: string;
  description?: string;
  expires_on?: string;
  items?: Array<{ label: string; cents: string }>;
  content?: { intro: string; sections: Term[]; rate: string } | null;
  amount_cents?: string;
  vat_cents?: string;
};
const euros = (n: string) =>
  new Intl.NumberFormat('el-GR', { style: 'currency', currency: 'EUR' }).format(Number(n) / 100);
export function mailFor(o: OfferMailData, template: typeof defaultMail) {
  const fill = (s: string) =>
    s.replace(/\{(πελάτης|τίτλος|link)\}/g, (_, k) =>
      k === 'πελάτης' ? o.client : k === 'τίτλος' ? o.title : o.link,
    );
  const subject = fill(financialText(template.subject, 180, 'Θέμα', true))
    .replace(/[\r\n]/g, ' ')
    .slice(0, 250);
  const body = fill(financialText(template.body, 2500, 'Email', true));
  const sections = [];
  if (o.content?.intro) sections.push({ heading: 'Εισαγωγή', body: o.content.intro });
  if (o.description) sections.push({ heading: 'Περιγραφή', body: o.description });
  if (o.items?.length)
    sections.push({ heading: 'Υπηρεσίες', body: o.items.map((i) => i.label + ' · ' + euros(i.cents)).join('\n') });
  if (o.amount_cents && o.vat_cents)
    sections.push({
      heading: 'Αξία και ΦΠΑ',
      body:
        'Καθαρή αξία ' +
        euros(String(BigInt(o.amount_cents) - BigInt(o.vat_cents))) +
        ' · ΦΠΑ ' +
        (o.content ? o.content.rate + '% ' : '') +
        euros(o.vat_cents) +
        ' · Σύνολο ' +
        euros(o.amount_cents),
    });
  for (const t of o.content?.sections ?? [])
    sections.push({ heading: t.title + (t.required ? ' · Υποχρεωτική αποδοχή' : ''), body: t.body });
  const expires = o.expires_on?.split('-').reverse().join('/') || '—';
  const heading = 'Προσφορά · ' + o.title;
  const metadata = 'Για ' + o.client + (o.expires_on ? ' · Ισχύει έως ' + expires : '');
  const text = [
    heading,
    metadata,
    body,
    ...sections.map((s) => s.heading + '\n' + s.body),
    o.link,
  ].join('\n\n');
  return {
    subject,
    text,
    html: renderBrandedFinancialEmail({
      subject,
      headline: heading,
      greeting: metadata,
      message: body,
      sections,
      preheader: subject,
      amount_label: 'Σύνολο με ΦΠΑ',
      amount: o.amount_cents ? euros(o.amount_cents) : undefined,
      project: o.title,
      detail_label: 'Πελάτης',
      detail_value: o.client,
      date_label: 'Ισχύει έως',
      date_value: expires,
      action_url: o.link,
      action_label: 'Προβολή προσφοράς',
      closing_note: 'Ευχαριστούμε για το ενδιαφέρον σας.',
    }),
  };
}

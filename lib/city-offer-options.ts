import {
  financialAmount,
  financialText,
  installmentPlan,
  FinancialInputError,
} from './city-financial-fields.ts';
export type Term = { title: string; body: string; required: boolean };
export const defaultMail = {
  subject: 'ILUMA · {τίτλος}',
  body: 'Καλησπέρα {πελάτης},\n\nΔείτε την προσφορά **{τίτλος}** και επιλέξτε τον τρόπο πληρωμής που σας εξυπηρετεί.',
};
export function pricing(rows: { amount: string }[], rate: string) {
  const net = rows.reduce((n, r) => n + financialAmount(r.amount, 'Υπηρεσία'), BigInt(0));
  const units = financialAmount(rate, 'Συντελεστής ΦΠΑ', true);
  if (units > BigInt(10000)) throw new FinancialInputError('Ο συντελεστής πρέπει να είναι 0–100%.');
  const vat = (net * units + BigInt(5000)) / BigInt(10000);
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
export function choices(total: bigint) {
  const max = total > 300000 ? 4 : total > 100000 ? 3 : 2;
  const plans = [[100], [40, 60], [30, 30, 40], [30, 20, 20, 30]];
  return plans
    .filter((p) => p.length === 1 || (p.length <= max && total >= p.length))
    .map((p) =>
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
export function mailFor(o: { client: string; title: string; link: string }, template: typeof defaultMail) {
  const fill = (s: string) =>
    s.replace(/\{(πελάτης|τίτλος|link)\}/g, (_, k) =>
      k === 'πελάτης' ? o.client : k === 'τίτλος' ? o.title : o.link,
    );
  const subject = fill(financialText(template.subject, 180, 'Θέμα', true))
    .replace(/[\r\n]/g, ' ')
    .slice(0, 250);
  const body = fill(financialText(template.body, 2500, 'Email', true));
  return {
    subject,
    text: body + '\n' + o.link,
    html:
      '<div style="font:16px/1.6 Arial;color:#173b33"><b>ILUMA</b><p>' +
      rich(body) +
      '</p><a style="display:inline-block;background:#126048;color:white;padding:12px 20px;border-radius:8px" href="' +
      rich(o.link) +
      '">Προβολή προσφοράς</a></div>',
  };
}

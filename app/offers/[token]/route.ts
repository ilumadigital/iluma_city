import { rich, choices } from '@/lib/city-offer-options';
import { FinancialInputError } from '@/lib/city-financial-fields';
import type { NextRequest } from 'next/server';
import { paymentPortalConfig, escapeHtml as e } from '@/lib/city-payment-links';
import { paymentHtml } from '@/lib/city-payment-page';
import { withCityTenant } from '@/lib/city-tenant';
import { proposalId, respondProposal } from '@/lib/city-proposals';
import { statementMoney } from '@/lib/city-client-statement';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Params = { params: Promise<{ token: string }> };
const page = (title: string, content: string, status = 200) =>
  paymentHtml(title, content, status, 'same-origin', false, 'Προσφορά υπηρεσιών');
const unavailable = () =>
  page('Η προσφορά δεν είναι διαθέσιμη', '<p>Ελέγξτε τον σύνδεσμο ή επικοινωνήστε με την ILUMA.</p>', 404);
const money = (value: string) => e(statementMoney(BigInt(value)));
async function handle(req: NextRequest, ctx: Params, write: boolean) {
  const config = paymentPortalConfig();
  if (!config || process.env.CITY_CRM_ENABLED !== 'true' || req.headers.get('host') !== config.origin.host)
    return unavailable();
  const { token } = await ctx.params;
  const id = proposalId(token, config);
  if (!id) return unavailable();
  try {
    let form: FormData | undefined;
    let action: string | undefined, name: string | undefined;
    if (write) {
      if (
        req.headers.get('origin') !== config.origin.origin ||
        req.headers.get('content-type') !== 'application/x-www-form-urlencoded' ||
        !/^\d{1,4}$/.test(req.headers.get('content-length') || '')
      )
        return unavailable();
      form = await req.formData();
      action = String(form.get('decision') || '');
      name = String(form.get('name') || '').trim();
      if (
        !['accepted', 'rejected'].includes(action) ||
        !name ||
        name.length > 120 ||
        form.get('confirm') !== 'yes'
      )
        return page('Ελέγξτε την απάντηση', '<p>Επιστρέψτε στην προσφορά και συμπληρώστε τα πεδία.</p>', 400);
    }
    const offer = await withCityTenant(config.actor, config.org, 'finance', (db, org) =>
      respondProposal(db, org, config.actor, id, action, name, form),
    );
    if (write)
      return page(
        'Η απάντησή σας καταχωρίστηκε',
        action === 'accepted'
          ? '<p>Ευχαριστούμε για την αποδοχή. Η ομάδα μας θα επικοινωνήσει μαζί σας για τα επόμενα βήματα. Δεν έγινε χρέωση.</p>'
          : '<p>Η προσφορά απορρίφθηκε. Ευχαριστούμε για την ενημέρωση.</p>',
      );
    return page(
      offer.title,
      `<section class="offer-details"><p>Για ${e(offer.client)} · Έκδοση ${offer.revision}</p>
   <p>Ισχύει έως ${e(offer.expires_on.split('-').reverse().join('/'))}</p>
   <p>${rich(offer.content?.intro ?? '')}</p><dl>${offer.items.map((i) => '<div><dt>' + e(i.label) + '</dt><dd>' + money(i.cents) + '</dd></div>').join('')}
   <div><dt>Καθαρή αξία</dt><dd>${money(String(BigInt(offer.amount_cents) - BigInt(offer.vat_cents)))}</dd></div><div><dt>ΦΠΑ ${offer.content ? e(offer.content.rate) + '%' : ''}</dt><dd>${money(offer.vat_cents)}</dd></div></dl><h2>Σύνολο ${money(offer.amount_cents)}</h2>
   <p style="white-space:pre-wrap;overflow-wrap:anywhere">${rich(offer.description)}</p>
   <form method="post">
   ${offer.content?.sections.map((t, i) => '<h3>' + e(t.title) + '</h3><p style="overflow-wrap:anywhere">' + rich(t.body) + '</p><label class="offer-confirm"><input type="checkbox" name="term' + i + '" value="yes" ' + (t.required ? 'required' : '') + '> Αποδέχομαι · ' + e(t.title) + (t.required ? ' (υποχρεωτικό)' : ' (προαιρετικό)') + '</label>').join('') ?? ''}
   ${
     offer.content
       ? '<h3>Τρόπος πληρωμής</h3>' +
         choices(BigInt(offer.amount_cents))
           .map(
             (p) =>
               '<label class="offer-confirm"><input style="width:22px;height:22px" type="radio" name="count" value="' +
               p.length +
               '" ' +
               (p.length === 1 ? 'checked' : '') +
               '> ' +
               (p.length === 1 ? 'Εφάπαξ' : p.length + ' δόσεις') +
               ' · ' +
               p.map((i) => money(i.amountCents)).join(' + ') +
               '</label>',
           )
           .join('') +
         (BigInt(offer.amount_cents) > 300000
           ? '<label>Αίτημα ειδικού διακανονισμού (προαιρετικό)<textarea name="request" maxlength="600"></textarea></label><p>Χρειάζεται έγκριση της ILUMA. Σε περίπτωση απόρριψης ισχύει η παραπάνω επιλογή σας.</p>'
           : '')
       : ''
   }
   <label>Ονοματεπώνυμο<input required maxlength="120" name="name" autocomplete="name"></label>
   <label class="offer-confirm"><input type="checkbox" required name="confirm" value="yes"> Έχω διαβάσει την προσφορά και μπορώ να απαντήσω για λογαριασμό του πελάτη.</label>
   <button name="decision" value="accepted">Αποδοχή προσφοράς</button>
   <button formnovalidate class="secondary" name="decision" value="rejected">Απόρριψη προσφοράς</button></form></section>`,
    );
  } catch (err) {
    if (err instanceof FinancialInputError)
      return page('Ελέγξτε την απάντηση', '<p>' + e(err.message) + '</p>', 400);
    return unavailable();
  }
}
export async function GET(req: NextRequest, ctx: Params) {
  return handle(req, ctx, false);
}
export async function POST(req: NextRequest, ctx: Params) {
  return handle(req, ctx, true);
}

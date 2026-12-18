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
    let action: string | undefined, name: string | undefined;
    if (write) {
      if (
        req.headers.get('origin') !== config.origin.origin ||
        req.headers.get('content-type') !== 'application/x-www-form-urlencoded' ||
        !/^\d{1,4}$/.test(req.headers.get('content-length') || '')
      )
        return unavailable();
      const form = await req.formData();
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
      respondProposal(db, org, config.actor, id, action, name),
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
   <dl>${offer.items.map((i) => '<div><dt>' + e(i.label) + '</dt><dd>' + money(i.cents) + '</dd></div>').join('')}
   <div><dt>ΦΠΑ</dt><dd>${money(offer.vat_cents)}</dd></div></dl><h2>Σύνολο ${money(offer.amount_cents)}</h2>
   <p style="white-space:pre-wrap;overflow-wrap:anywhere">${e(offer.description)}</p>
   <form method="post"><label>Ονοματεπώνυμο<input required maxlength="120" name="name" autocomplete="name"></label>
   <label class="offer-confirm"><input type="checkbox" required name="confirm" value="yes"> Έχω διαβάσει την προσφορά και μπορώ να απαντήσω για λογαριασμό του πελάτη.</label>
   <button name="decision" value="accepted">Αποδοχή προσφοράς</button>
   <button class="secondary" name="decision" value="rejected">Απόρριψη προσφοράς</button></form></section>`,
    );
  } catch {
    return unavailable();
  }
}
export async function GET(req: NextRequest, ctx: Params) {
  return handle(req, ctx, false);
}
export async function POST(req: NextRequest, ctx: Params) {
  return handle(req, ctx, true);
}

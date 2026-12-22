import {offerPage} from '@/lib/city-offer-page';
import { FinancialInputError } from '@/lib/city-financial-fields';
import type { NextRequest } from 'next/server';
import { paymentPortalConfig, escapeHtml as e } from '@/lib/city-payment-links';
import { paymentHtml } from '@/lib/city-payment-page';
import { withCityTenant } from '@/lib/city-tenant';
import { proposalId, respondProposal } from '@/lib/city-proposals';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Params = { params: Promise<{ token: string }> };
const page = (title: string, content: string, status = 200) =>
  paymentHtml(title, content, status, 'same-origin', false, 'Προσφορά υπηρεσιών');
const unavailable = () =>
  page('Η προσφορά δεν είναι διαθέσιμη', '<p>Ελέγξτε τον σύνδεσμο ή επικοινωνήστε με την ILUMA.</p>', 404);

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
          ? offer.acceptance?.request
          ? '<p>Η συμφωνία οριστικοποιήθηκε. Το αίτημα διακανονισμού περιμένει έγκριση της ILUMA. Δεν έγινε χρέωση.</p>'
          : '<p>Η συμφωνία οριστικοποιήθηκε. '+(offer.content?.recipient||offer.email?'Θα λάβετε το προτιμολόγιο και τον σύνδεσμο πληρωμής με email.':'Επικοινωνήστε με την ILUMA για τον σύνδεσμο πληρωμής.')+' Δεν έγινε χρέωση.</p>'
          : '<p>Η προσφορά απορρίφθηκε. Ευχαριστούμε για την ενημέρωση.</p>',
      );
    return page(offer.title,offerPage(offer,offer.revision));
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

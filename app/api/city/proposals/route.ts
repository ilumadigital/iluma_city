import { NextResponse, type NextRequest } from 'next/server';
import { getVerifiedCityUserId } from '@/lib/city-session';
import { CityAccessError, withCityTenant } from '@/lib/city-tenant';
import { FinancialInputError, financialId } from '@/lib/city-financial-fields';
import { financialDeliveryConfig, sendFinancialEmail } from '@/lib/city-financial-mail';
import { escapeHtml } from '@/lib/city-payment-links';
import { controlState } from '@/lib/city-automation';
import { listProposals, addProposal } from '@/lib/city-proposals';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const json = (value: unknown, status = 200) =>
  NextResponse.json(value, { status, headers: { 'Cache-Control': 'private, no-store' } });
async function handle(req: NextRequest, write: boolean) {
  try {
    if (process.env.CITY_CRM_ENABLED !== 'true') throw new CityAccessError(503, 'Το CRM είναι ανενεργό.');
    const actor = await getVerifiedCityUserId(req);
    if (!actor) throw new CityAccessError(401, 'Απαιτείται σύνδεση.');
    if (
      write &&
      (req.headers.get('origin') !== process.env.BETTER_AUTH_URL ||
        req.headers.get('content-type') !== 'application/json' ||
        !/^\d{1,5}$/.test(req.headers.get('content-length') ?? ''))
    )
      throw new CityAccessError(400, 'Έλεγξε το αίτημα.');
    const input = write ? await req.json() : null;
    const delivery = financialDeliveryConfig();
    const canSend = delivery?.mode === 'live' && process.env.CITY_FINANCIAL_AUTOMATIONS_PAUSED !== 'true';
    const tenant = req.headers.get('x-city-organization-id');
    if (write && input?.action === 'send') {
      if (!canSend || delivery?.mode !== 'live')
        throw new CityAccessError(409, 'Η αποστολή email δεν είναι ενεργή.');
      const id = financialId(input.id);
      const { org, link, email } = await withCityTenant(actor, tenant, 'finance', async (db, org, role) => {
        if (!['owner', 'admin'].includes(role)) throw new CityAccessError(403, 'Απαιτείται διαχειριστής.');
        if ((await controlState(db, org)).paused)
          throw new CityAccessError(409, 'Οι αποστολές είναι σε παύση.');
        const offer = (await listProposals(db, org)).find((o) => o.id === id);
        if (
          !offer?.active ||
          !offer.link ||
          !offer.email ||
          offer.email !== input.email ||
          !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(offer.email)
        )
          throw new CityAccessError(409, 'Έλεγξε τον παραλήπτη και την ισχύ της προσφοράς.');
        const reserved = await db.query(
          "UPDATE city_crm.proposals SET delivery_started=now(),delivery_actor=$3 WHERE organization_id=$1 AND id=$2 AND state='open' AND delivery_started IS NULL",
          [org, id, actor],
        );
        if (!reserved.rowCount)
          throw new CityAccessError(409, 'Η αποστολή έχει ήδη ζητηθεί ή η προσφορά έκλεισε.');
        return { org, link: offer.link, email: offer.email };
      });
      const text =
        'Καλησπέρα σας,\n\nΜπορείτε να διαβάσετε την προσφορά της ILUMA και να απαντήσετε στον προσωπικό σύνδεσμο που ακολουθεί.\n' +
        link;
      const result = await sendFinancialEmail(
        org,
        {
          jobId: 'offer-' + id,
          kind: 'proforma',
          pdf: Buffer.alloc(0),
          envelope: {
            from: delivery.from,
            to: [email],
            subject: 'Η προσφορά σας από την ILUMA',
            text,
            html:
              '<p>Καλησπέρα σας,</p><p>Μπορείτε να διαβάσετε την προσφορά και να απαντήσετε μέσω του προσωπικού σας συνδέσμου.</p><a href="' +
              escapeHtml(link) +
              '">Προβολή προσφοράς ILUMA</a>',
          },
        },
        delivery.apiKey,
      );
      await withCityTenant(actor, org, 'finance', (db, org) =>
        db.query(
          "UPDATE city_crm.proposals SET delivery_result=$3 WHERE organization_id=$1 AND id=$2 AND state='open'",
          [org, id, result.ok ? 'submitted' : 'review'],
        ),
      );
      return json({ delivery: result.ok ? 'submitted' : 'review' });
    }
    return json(
      await withCityTenant(
        actor,
        req.headers.get('x-city-organization-id'),
        'finance',
        async (db, org, role) => {
          if (!write)
            return {
              offers: await listProposals(db, org),
              canSend: canSend && ['owner', 'admin'].includes(role) && !(await controlState(db, org)).paused,
            };
          if (input?.action === 'withdraw') {
            const status = await db.query(
              "UPDATE city_crm.proposals SET state='withdrawn',resolved_at=now() WHERE organization_id=$1 AND id=$2 AND state='open'",
              [org, financialId(input.id)],
            );
            if (!status.rowCount) throw new CityAccessError(409, 'Η προσφορά έκλεισε.');
            return { ok: true };
          }
          return addProposal(db, org, input || {});
        },
      ),
    );
  } catch (e) {
    if (e instanceof CityAccessError) return json({ error: e.message }, e.status);
    if (e instanceof FinancialInputError) return json({ error: e.message }, 400);
    return json({ error: 'Η ενέργεια δεν επιβεβαιώθηκε. Ανανέωσε τη λίστα.' }, 503);
  }
}
export async function GET(req: NextRequest) {
  return handle(req, false);
}
export async function POST(req: NextRequest) {
  return handle(req, true);
}

import { after, NextResponse, type NextRequest } from 'next/server';
import { planPublicLink, saveMessageLinks, publicDestination } from '@/lib/city-public-sms';
import { paymentPortalConfig } from '@/lib/city-payment-links';
import { getVerifiedCityUserId } from '@/lib/city-session';
import { withCityTenant, CityAccessError } from '@/lib/city-tenant';
import { financialId, FinancialInputError } from '@/lib/city-financial-fields';
import {
  drainMessages,
  planMessages,
  requireSender,
  queueMessages,
  messageReport,
  stopMessages,
} from '@/lib/city-messages';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const json = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
async function handle(req: NextRequest) {
  try {
    if (process.env.CITY_CRM_ENABLED !== 'true') return json({}, 503);
    const actor = await getVerifiedCityUserId(req);
    if (!actor) return json({}, 401);
    const tenant = req.headers.get('x-city-organization-id');
    const run = <T>(fn: Parameters<typeof withCityTenant<T>>[3]) =>
      withCityTenant(actor, tenant, 'write', (db, org, role) => {
        requireSender(role);
        return fn(db, org, role);
      });
    if (req.method === 'GET') {
      const id = req.nextUrl.searchParams.get('id');
      return json(await run((db, org) => messageReport(db, org, id ? financialId(id) : undefined)));
    }
    if (req.headers.get('origin') !== process.env.BETTER_AUTH_URL) return json({}, 403);
    if (
      req.headers.get('content-type') !== 'application/json' ||
      Number(req.headers.get('content-length')) > 24000
    )
      return json({}, 400);
    const raw = await req.text();
    if (Buffer.byteLength(raw) > 24000) return json({}, 413);
    const input = JSON.parse(raw);
    if (input?.action === 'shorten-invitation') {
      const url = typeof input.url === 'string' && input.url.length <= 8000 && publicDestination(input.url);
      if (!url || !url.startsWith('https://iluma.gr/contact/?') || !new URL(url).searchParams.get('service'))
        return json({ error: 'Χρειάζεται έγκυρος σύνδεσμος πρόσκλησης.' }, 400);
      return json(await run(async (db, org) => {
        const config = paymentPortalConfig();
        if (!config || config.org !== org) throw new CityAccessError(409, 'Δεν έχει ρυθμιστεί η συντόμευση συνδέσμων.');
        const links = new Map<string, string>();
        const short = await planPublicLink(db, config, url, links);
        await saveMessageLinks(db, org, links);
        return { url: short.url };
      }));
    }
    if (input?.action === 'preview')
      return json(await run(async (db, org) => (await planMessages(db, org, input.draft)).preview));
    const key = financialId(input?.id);
    if (input.action === 'stop') {
      await run((db, org) => stopMessages(db, org, key));
      return json({ stopped: true });
    }
    if (input.action !== 'send' || input.confirm !== true || !input.digest) return json({}, 400);
    const org = await run(async (db, org) => {
      await queueMessages(db, org, actor, input.draft, key, input.digest);
      return org;
    });
    after(async () => {
      try {
        await drainMessages(actor, org, key);
      } catch {
        console.warn('CITY_MESSAGES_PENDING');
      }
    });
    return json({ id: key }, 202);
  } catch (e) {
    if (e instanceof CityAccessError) return json({ error: e.message }, e.status);
    if (e instanceof SyntaxError || e instanceof FinancialInputError)
      return json({ error: 'Έλεγξε τα στοιχεία αποστολής.' }, 400);
    return json({ error: 'Η ενέργεια δεν επιβεβαιώθηκε. Έλεγξε το ιστορικό αποστολών.' }, 503);
  }
}
export { handle as GET, handle as POST };

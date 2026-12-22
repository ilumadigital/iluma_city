import { NextResponse, type NextRequest } from 'next/server';
import { getVerifiedCityUserId } from '@/lib/city-session';
import { CityAccessError, withCityTenant } from '@/lib/city-tenant';
import { checkedTemplate, readPushTemplates, savePushTemplate } from '@/lib/city-push-template-db';
import { samplePush } from '@/lib/city-push-templates';
import { digest, notify, pushKey } from '@/lib/city-push';
import { subscription } from '@/lib/city-push-fields';
import { decryptIntegrationCredentials } from '@/lib/city-settings-crypto';

const json = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });

async function handle(req: NextRequest) {
  try {
    const actor = await getVerifiedCityUserId(req);
    if (!actor || process.env.CITY_CRM_ENABLED !== 'true') return json({ error: 'Απαιτείται σύνδεση.' }, 403);
    const post = req.method === 'POST';
    if (post && (req.headers.get('origin') !== process.env.BETTER_AUTH_URL ||
        req.headers.get('content-type')?.split(';')[0] !== 'application/json' ||
        !/^[1-9][0-9]{0,3}$/.test(req.headers.get('content-length') ?? '')))
      return json({ error: 'Μη έγκυρο αίτημα.' }, 400);
    const input = post ? await req.json() : null;
    const result = await withCityTenant(actor, req.headers.get('x-city-organization-id'), 'read', async (db, org, role) => {
      if (role !== 'admin' && role !== 'owner')
        throw new CityAccessError(403, 'Τα πρότυπα της ομάδας τα διαχειρίζονται μόνο οι διαχειριστές.');
      if (!post) return { templates: await readPushTemplates(db, org) };
      if (input?.action === 'save') return { saved: await savePushTemplate(db, org, input.template) };
      if (input?.action !== 'preview') throw new CityAccessError(400, 'Μη έγκυρη ενέργεια.');
      const template = checkedTemplate(input.template);
      if (!pushKey(org)) throw new CityAccessError(503, 'Δεν έχει ρυθμιστεί η υπηρεσία Web Push.');
      if (typeof input.endpoint !== 'string' || input.endpoint.length > 2048)
        throw new CityAccessError(400, 'Επίλεξε ενεργή συσκευή.');
      // Only a stored subscription of the signed-in user can receive a sample.
      const { rows: [device] } = await db.query<{ secret: string }>(
        'SELECT secret FROM city_crm.push_devices WHERE organization_id=$1 AND recipient=$2 AND device=$3 AND secret IS NOT NULL',
        [org, actor, digest(input.endpoint)],
      );
      const sub = device && subscription(decryptIntegrationCredentials(org, 'push', device.secret));
      if (!sub || sub.endpoint !== input.endpoint)
        throw new CityAccessError(409, 'Ενεργοποίησε πρώτα τις ειδοποιήσεις σε αυτή τη συσκευή.');
      return { sub, sample: samplePush(template) };
    });
    if (result.sub) {
      await notify(result.sub, 'test', 'template-preview', {
        title: result.sample.title, body: result.sample.body, path: '/settings?push=1',
      });
      return json({ sent: true });
    }
    return json(result);
  } catch (issue) {
    if (issue instanceof CityAccessError) return json({ error: issue.message }, issue.status);
    if (issue instanceof SyntaxError) return json({ error: 'Μη έγκυρα στοιχεία.' }, 400);
    return json({ error: 'Η ενέργεια δεν ολοκληρώθηκε. Δοκίμασε ξανά.' }, 503);
  }
}

export const GET = handle;
export const POST = handle;

import { type NextRequest, NextResponse } from 'next/server';
import { withCityTenant, CityAccessError } from '@/lib/city-tenant';
import { getVerifiedCityUserId } from '@/lib/city-session';
import { encryptIntegrationCredentials } from '@/lib/city-settings-crypto';
import { readPushTemplates } from '@/lib/city-push-template-db';
import { renderPush } from '@/lib/city-push-templates';
import { subscription } from '@/lib/city-push-fields';
import { digest, notify, pushKey } from '@/lib/city-push';
const json = (value: unknown, status = 200) =>
  NextResponse.json(value, { status, headers: { 'Cache-Control': 'private, no-store' } });

async function handle(req: NextRequest) {
  try {
    const actor = await getVerifiedCityUserId(req);
    if (!actor || process.env.CITY_CRM_ENABLED !== 'true') return json({}, 403);
    const post = req.method === 'POST';
    if (
      post &&
      (req.headers.get('origin') !== process.env.BETTER_AUTH_URL ||
        req.headers.get('content-type') !== 'application/json' ||
        !/^\d{1,4}$/.test(req.headers.get('content-length') || ''))
    )
      return json({}, 400);
    const body = post ? await req.json() : {};
    const sub = subscription(body?.subscription);
    if (post && (!sub || !['subscribe', 'unsubscribe', 'status', 'test'].includes(body.action)))
      return json({}, 400);
    const info = await withCityTenant(actor, null, 'read', async (db, org, role) => {
      const key = pushKey(org);
      const financial = ['owner', 'admin', 'finance'].includes(role);
      if (!sub) return { key, financial, active: false };
      const params = [org, actor, digest(sub.endpoint)];
      if (body.action === 'unsubscribe') {
        await db.query(
          'UPDATE city_crm.push_devices SET secret=NULL WHERE organization_id=$1 AND recipient=$2 AND device=$3',
          params,
        );
        return { key, financial, active: false };
      }
      if (!key) throw new CityAccessError(503, 'Push unavailable');
      if (body.action === 'subscribe') {
        await db.query(
          `INSERT INTO city_crm.push_devices AS d(organization_id,recipient,device,secret)
      VALUES($1,$2,$3,$4) ON CONFLICT(organization_id,recipient,device)
      DO UPDATE SET secret=excluded.secret,activated_at=CASE WHEN d.secret IS NULL THEN now() ELSE d.activated_at END`,
          [...params, encryptIntegrationCredentials(org, 'push', sub)],
        );
      }
      const active = !!(
        await db.query(
          'SELECT 1 FROM city_crm.push_devices WHERE organization_id=$1 AND recipient=$2 AND device=$3 AND secret IS NOT NULL',
          params,
        )
      ).rowCount;
      const test = body.action === 'test' && active
        ? renderPush('test', {}, (await readPushTemplates(db, org, 'test'))[0]) : null;
      return { key, financial, active, test };
    });
    if (sub && 'test' in info && info.test) await notify(sub, 'test', 'device-test', info.test);
    return json({ key: info.key, financial: info.financial, active: info.active });
  } catch (e) {
    return json({}, e instanceof CityAccessError ? e.status : 503);
  }
}
export const GET = handle;
export const POST = handle;

import { NextResponse, type NextRequest } from 'next/server';
import { savedMeetings, loadMeetings } from '@/lib/city-lead-meetings';
import { bookingUntil } from '@/lib/city-agenda-fields';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { getVerifiedCityUserId } from '@/lib/city-session';
import { withCityTenant, CityAccessError } from '@/lib/city-tenant';
import {
  decryptIntegrationCredentials as decrypt,
  encryptIntegrationCredentials as encrypt,
} from '@/lib/city-settings-crypto';
import {
  appointment,
  calendarItemId,
  book,
  exchange,
  mailbox,
  redirectUri,
  scope,
} from '@/lib/city-calendar';
import { saveWork } from '@/lib/city-work';

const cookie = 'city-google-flow';
const json = (value: unknown, status = 200) =>
  NextResponse.json(value, { status, headers: { 'Cache-Control': 'private, no-store' } });
function finish(ok: boolean) {
  const response = NextResponse.redirect(
    new URL('/settings?calendar=' + (ok ? 'connected' : 'error'), process.env.BETTER_AUTH_URL),
  );
  response.headers.set('Referrer-Policy', 'no-referrer');
  response.cookies.set(cookie, '', { maxAge: 0, path: '/api/city/calendar' });
  return response;
}
async function handle(req: NextRequest) {
  const query = req.nextUrl.searchParams;
  const callback = query.has('code') || query.has('error');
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
    const input = post ? await req.json() : {};
    const { org, role } = await withCityTenant(actor, null, 'write', async (_, org, role) => ({ org, role }));
    if (!post || input?.action === 'authorize') {
      if (!['owner', 'admin'].includes(role)) return json({}, 403);
      if (callback) {
        const flow = decrypt(org, 'calendar', req.cookies.get(cookie)?.value || '');
        const code = query.get('code');
        if (
          !code ||
          flow.state !== query.get('state') ||
          flow.actor !== actor ||
          Number(flow.expires) < Date.now()
        )
          return finish(false);
        const credentials = { client_id: String(flow.client_id), client_secret: String(flow.client_secret) };
        const token = await exchange({
          ...credentials,
          code,
          grant_type: 'authorization_code',
          redirect_uri: redirectUri(),
          code_verifier: String(flow.verifier),
        });
        if (!token.refresh_token || !token.scope?.split(' ').includes(scope.split(' ')[2]))
          return finish(false);
        const profile = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
          headers: { Authorization: 'Bearer ' + token.access_token },
          signal: AbortSignal.timeout(10000),
          cache: 'no-store',
          redirect: 'error',
        });
        const user = await profile.json();
        if (!profile.ok || user.email_verified !== true || user.email?.toLowerCase() !== mailbox)
          return finish(false);
        await withCityTenant(actor, org, 'write', (db, id) =>
          db.query(
            `INSERT INTO city_crm.calendar_connection(organization_id,encrypted)
      VALUES($1,$2) ON CONFLICT(organization_id) DO UPDATE SET encrypted=excluded.encrypted,updated_at=now()`,
            [id, encrypt(id, 'calendar', { ...credentials, refresh_token: token.refresh_token })],
          ),
        );
        return finish(true);
      }
      if (!post) {
        const result = await withCityTenant(actor, org, 'read', (db, id) =>
          db.query('SELECT updated_at FROM city_crm.calendar_connection WHERE organization_id=$1', [id]),
        );
        return json({ connected: !!result.rowCount, redirect: redirectUri() });
      }
      const { client_id, client_secret } = input;
      if (
        typeof client_id !== 'string' ||
        !/^[a-z0-9-]{5,200}\.apps\.googleusercontent\.com$/.test(client_id) ||
        typeof client_secret !== 'string' ||
        !/^\S{8,250}$/.test(client_secret)
      )
        return json({ error: 'Έλεγξε τα στοιχεία OAuth.' }, 400);
      const state = randomBytes(32).toString('base64url'),
        verifier = randomBytes(48).toString('base64url');
      const params = new URLSearchParams({
        client_id,
        state,
        scope,
        access_type: 'offline',
        prompt: 'consent',
        login_hint: mailbox,
        response_type: 'code',
        redirect_uri: redirectUri(),
        code_challenge_method: 'S256',
        code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      });
      const response = json({ url: 'https://accounts.google.com/o/oauth2/v2/auth?' + params });
      response.cookies.set(
        cookie,
        encrypt(org, 'calendar', {
          actor,
          state,
          client_id,
          client_secret,
          verifier,
          expires: Date.now() + 600000,
        }),
        {
          path: '/api/city/calendar',
          maxAge: 600,
          httpOnly: true,
          secure: redirectUri().startsWith('https:'),
          sameSite: 'lax',
        },
      );
      return response;
    }
    if (typeof input?.lead !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(input.lead))
      return json({}, 400);
    input.lead = input.lead.toLowerCase();
    const lead = await withCityTenant(
      actor,
      org,
      'write',
      async (db, id) =>
        (
          await db.query(
            `
    SELECT l.company_name,l.client_id,c.encrypted FROM city_crm.leads l LEFT JOIN city_crm.calendar_connection c USING (organization_id)
    WHERE l.organization_id=$1 AND l.id=$2 AND l.deleted_at IS NULL`,
            [id, input.lead],
          )
        ).rows[0],
    );
    if (!lead) return json({ error: 'Το lead δεν βρέθηκε.' }, 404);
    if (!lead.encrypted)
      return json({ error: 'Σύνδεσε το sales@iluma.gr στις Ρυθμίσεις → Διασυνδέσεις.' }, 409);
    const event = appointment(input, org, lead.company_name);
    const id = calendarItemId(event.id);
    const lease = randomUUID();
    const snapshots = await withCityTenant(actor, org, 'write', async (db, org) => {
      const current = await db.query(
        'SELECT 1 FROM city_crm.leads WHERE organization_id=$1 AND id=$2 AND deleted_at IS NULL FOR UPDATE',
        [org, input.lead],
      );
      if (!current.rowCount) throw new CityAccessError(404, 'Το lead δεν βρέθηκε.');
      const held = await db.query(
        `INSERT INTO city_crm.calendar_bookings(organization_id,lead_id,lease,expires)
        VALUES($1,$2,$3,now()+interval '90 seconds') ON CONFLICT(organization_id,lead_id)
        DO UPDATE SET lease=EXCLUDED.lease,expires=EXCLUDED.expires WHERE calendar_bookings.expires<=now()`,
        [org, input.lead, lease],
      );
      if (!held.rowCount) throw new CityAccessError(409, 'Γίνεται ήδη αποθήκευση συνάντησης.');
      if (
        (
          await db.query(
            "SELECT 1 FROM city_crm.calendar_removals WHERE organization_id=$1 AND kind='calendar' AND target=$2",
            [org, id],
          )
        ).rowCount
      )
        throw new CityAccessError(409, 'Αυτή η ώρα έχει ήδη διαγραφεί. Επίλεξε άλλη ώρα.');
      return savedMeetings(db, org, [input.lead]);
    });
    try {
      const current = await loadMeetings(snapshots, true);
      const now = Date.now();
      if (bookingUntil(current[input.lead] ?? [], now) > now)
        throw new CityAccessError(409, 'Υπάρχει ήδη προγραμματισμένο Meet ή ραντεβού. Έλεγξε το Calendar.');
      const result = await book(event, decrypt(org, 'calendar', lead.encrypted));
      try {
        await withCityTenant(actor, org, 'write', async (db, org) => {
          await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [event.id]);
          if (
            (
              await db.query('SELECT 1 FROM city_crm.work_items WHERE organization_id=$1 AND id=$2', [
                org,
                id,
              ])
            ).rowCount
          )
            return;
          await saveWork(db, org, {
            id,
            version: 0,
            kind: 'calendar',
            title: event.summary.slice(0, 160),
            stage: 'Ραντεβού',
            priority: 2,
            lead_id: input.lead,
            client_id: lead.client_id,
            due_at: input.when,
            notes: [result.meet || input.location, result.url].filter(Boolean).join('\n'),
          });
        });
        return json(result);
      } catch {
        return json({ ...result, localError: true });
      }
    } finally {
      await withCityTenant(actor, org, 'write', (db) =>
        db.query(
          'UPDATE city_crm.calendar_bookings SET expires=now() WHERE organization_id=$1 AND lead_id=$2 AND lease=$3',
          [org, input.lead, lease],
        ),
      ).catch(() => {});
    }
  } catch (e) {
    if (callback) return finish(false);
    if (e instanceof CityAccessError) return json({ error: e.message }, e.status);
    return json({ error: 'Δεν επιβεβαιώθηκε το αποτέλεσμα. Έλεγξε το Google Calendar.' }, 503);
  }
}
export const GET = handle;
export const POST = handle;

import { NextResponse, type NextRequest } from 'next/server';
import { getCityPool } from '@/lib/city-crm-db';
import { getVerifiedCityUserId } from '@/lib/city-session';
import { getCityAuth } from '@/lib/auth';
import { CityAccessError, withCityTenant } from '@/lib/city-tenant';
import { FinancialInputError, financialText } from '@/lib/city-financial-fields';
import { teamOperation, notices, markRead, inviteHash, inviteEmail } from '@/lib/city-team';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const json = (value: unknown, status = 200) =>
  NextResponse.json(value, { status, headers: { 'Cache-Control': 'private, no-store' } });

async function onboard(input: Record<string, unknown>, req: NextRequest) {
  const register = input.action === 'register';
  const session = await getCityAuth().api.getSession({ headers: req.headers });
  if (!register && !session?.user.twoFactorEnabled)
    throw new CityAccessError(403, 'Συνδέσου και ενεργοποίησε το 2FA.');
  const address = inviteEmail(register ? input.email : session?.user.email);
  const digest = inviteHash(financialText(input.token, 64, 'Πρόσκληση', true));
  const db = await getCityPool().connect();
  try {
    await db.query('BEGIN');
    await db.query("SELECT set_config('app.city_user_id',$1,true)", [register ? '' : session!.user.id]);
    const {
      rows: [{ valid }],
    } = await db.query('SELECT city_crm.team_redeem($1,$2,$3) AS valid', [digest, address, !register]);
    if (!valid) throw new CityAccessError(409, 'Έλεγξε την πρόσκληση, το email και αν είσαι ήδη μέλος.');
    if (register) {
      if (typeof input.password !== 'string' || input.password.length < 12 || input.password.length > 128)
        throw new CityAccessError(400, 'Ο κωδικός χρειάζεται 12 έως 128 χαρακτήρες.');
      const name = financialText(input.name, 100, 'Όνομα', true);
      try {
        await getCityAuth().api.createUser({
          body: { email: address, name, password: input.password, role: 'user' },
        });
      } catch {
        throw new CityAccessError(
          409,
          'Δεν δημιουργήθηκε νέος λογαριασμός. Αν έχεις ήδη λογαριασμό, συνδέσου.',
        );
      }
    }
    await db.query('COMMIT');
    return { ok: true };
  } catch (e) {
    await db.query('ROLLBACK');
    throw e;
  } finally {
    db.release();
  }
}

async function handle(req: NextRequest, write: boolean) {
  try {
    if (process.env.CITY_CRM_ENABLED !== 'true') throw new CityAccessError(503, 'Το CRM είναι ανενεργό.');
    if (
      write &&
      (req.headers.get('origin') !== process.env.BETTER_AUTH_URL ||
        req.headers.get('content-type') !== 'application/json' ||
        !/^\d{1,5}$/.test(req.headers.get('content-length') || '') ||
        Number(req.headers.get('content-length')) > 16000)
    )
      throw new CityAccessError(403, 'Έλεγξε το αίτημα.');
    const input = write ? await req.json() : { action: 'list' };
    if (!input || typeof input !== 'object' || Array.isArray(input))
      throw new CityAccessError(400, 'Έλεγξε τα στοιχεία.');
    if (write && ['register', 'accept'].includes(input.action)) return json(await onboard(input, req));
    const actor = await getVerifiedCityUserId(req);
    if (!actor) throw new CityAccessError(401, 'Απαιτείται σύνδεση.');
    return json(
      await withCityTenant(
        actor,
        req.headers.get('x-city-organization-id'),
        'read',
        async (db, org, role) => {
          if (!write && req.nextUrl.searchParams.has('inbox'))
            return notices(db, org, actor, req.nextUrl.searchParams.get('inbox') === 'unread');
          if (write && input.action === 'seen') return markRead(db, org, input.ids);
          return teamOperation(db, org, role, input);
        },
      ),
    );
  } catch (e) {
    if (e instanceof CityAccessError) return json({ error: e.message }, e.status);
    if (e instanceof FinancialInputError || e instanceof SyntaxError)
      return json({ error: 'Έλεγξε τα στοιχεία.' }, 400);
    if (e && typeof e === 'object' && 'code' in e && e.code === '42501')
      return json({ error: 'Δεν επιτρέπεται η αλλαγή.' }, 403);
    return json({ error: 'Η ενέργεια δεν επιβεβαιώθηκε. Ανανέωσε τη σελίδα.' }, 503);
  }
}
export async function GET(req: NextRequest) {
  return handle(req, false);
}
export async function POST(req: NextRequest) {
  return handle(req, true);
}

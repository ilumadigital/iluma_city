import { NextResponse, type NextRequest } from 'next/server';
import { getVerifiedCityUserId } from '@/lib/city-session';
import { CityAccessError, withCityTenant } from '@/lib/city-tenant';
import { financialText, financialId, FinancialInputError } from '@/lib/city-financial-fields';
import { projectOptions, projectAction } from '@/lib/city-project-money';
import { listWork, saveWork, orderWork, meetingCard, deleteTodo } from '@/lib/city-work';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const json = (value: unknown, status = 200) =>
  NextResponse.json(value, { status, headers: { 'Cache-Control': 'no-store' } });
async function handle(req: NextRequest, write: boolean) {
  try {
    if (process.env.CITY_CRM_ENABLED !== 'true') throw new CityAccessError(503, 'Το CRM είναι ανενεργό.');
    const actor = await getVerifiedCityUserId(req);
    if (!actor) throw new CityAccessError(401, 'Απαιτείται σύνδεση.');
    if (write) {
      if (req.headers.get('origin') !== process.env.BETTER_AUTH_URL)
        throw new CityAccessError(403, 'Μη έγκυρη προέλευση.');
      if (
        req.headers.get('content-type') !== 'application/json' ||
        !/^\d{1,5}$/.test(req.headers.get('content-length') ?? '')
      )
        throw new CityAccessError(400, 'Έλεγξε το αίτημα.');
    }
    const input = write ? await req.json() : null;
    if (write && (!input || typeof input !== 'object')) throw new CityAccessError(400, 'Μη έγκυρη εγγραφή.');
    const params = req.nextUrl.searchParams;
    return json(
      await withCityTenant(
        actor,
        req.headers.get('x-city-organization-id'),
        'read',
        async (db, org, role) => {
          if(params.get('mode')==='callbacks'||input?.kind==='callbacks') throw new CityAccessError(404,'Η ενότητα έχει καταργηθεί.');
          const options = params.get('project');
          if ((!write && options) || (write && ['link', 'unlink'].includes(input.action))) {
            if (!['owner', 'admin', 'finance'].includes(role))
              throw new CityAccessError(403, 'Απαιτείται πρόσβαση στα οικονομικά.');
            return write ? projectAction(db, org, input) : projectOptions(db, org, financialId(options));
          }
          if (!write) {
            const history = params.get('history');
            if (history)
              return {
                history: (
                  await db.query(
                    'SELECT h.at,h.version,h.snapshot,p.display_name FROM city_crm.work_history h LEFT JOIN city_crm.work_profiles p ON p.organization_id=h.organization_id AND p.user_id=h.actor WHERE h.organization_id=$1 AND h.item_id=$2 ORDER BY h.version DESC',
                    [org, financialId(history)],
                  )
                ).rows,
              };
            const term = params.get('q')?.trim().slice(0, 120);
            if (term)
              return {
                matches: (
                  await db.query(
                    `SELECT * FROM (
     SELECT id,name,'client' AS kind FROM city_crm.clients WHERE organization_id=$1 AND deleted_at IS NULL
     UNION ALL SELECT id,company_name,'lead' FROM city_crm.leads WHERE organization_id=$1 AND deleted_at IS NULL
     UNION ALL SELECT id,title,kind FROM city_crm.work_items WHERE organization_id=$1 AND kind<>'callbacks' AND NOT archived
     UNION ALL SELECT client_id,number,'document' FROM city_crm.financial_documents WHERE organization_id=$1
     UNION ALL SELECT client_id,title,'agreement' FROM city_crm.financial_agreements WHERE organization_id=$1
     UNION ALL SELECT client_id,reference,'payment' FROM city_crm.financial_payments WHERE organization_id=$1
    ) candidates WHERE position(lower($2) IN lower(name))>0 AND ($3::text IS NULL OR kind=$3) ORDER BY name,id LIMIT 25`,
                    [org, term, params.get('type')],
                  )
                ).rows,
              };
            return listWork(
              db,
              org,
              actor,
              role,
              params.get('mode') ?? 'home',
              params.get('archive') === '1',
            );
          }
          if (role === 'viewer') throw new CityAccessError(403, 'Χρειάζεται δικαίωμα επεξεργασίας.');
          if (input.action === 'deleteTodo') return deleteTodo(db,org,input);
          if (input.action === 'order') return orderWork(db, org, input);
          if (input.action === 'meeting-card') return meetingCard(db, org, input);
          if (input.action === 'profile') {
            const target = Number(input.target);
            if (!Number.isInteger(target) || target < 0 || target > 1000)
              throw new CityAccessError(400, 'Έλεγξε τον στόχο κλήσεων.');
            await db.query(
              `INSERT INTO city_crm.work_profiles(organization_id,display_name,call_target) VALUES($1,$2,$3)
    ON CONFLICT(organization_id,user_id) DO UPDATE SET display_name=EXCLUDED.display_name,call_target=EXCLUDED.call_target`,
              [org, financialText(input.name, 100, 'Όνομα', true), target],
            );
            return { ok: true };
          }
          return saveWork(db, org, input);
        },
      ),
    );
  } catch (e) {
    if (e && typeof e === 'object' && 'constraint' in e && e.constraint === 'project_bound_client')
      return json({ error: 'Η κάρτα συνδέεται με συμφωνία. Ζήτησε αποσύνδεση πριν αλλάξεις πελάτη.' }, 409);
    if (e instanceof CityAccessError) return json({ error: e.message }, e.status);
    if (e instanceof FinancialInputError || e instanceof SyntaxError)
      return json({ error: 'Έλεγξε τα στοιχεία της εγγραφής.' }, 400);
    return json({ error: 'Δεν επιβεβαιώθηκε η ενέργεια. Ανανέωσε τη λίστα.' }, 503);
  }
}
export async function GET(req: NextRequest) {
  return handle(req, false);
}
export async function POST(req: NextRequest) {
  return handle(req, true);
}

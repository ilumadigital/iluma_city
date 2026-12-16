import type { NextRequest } from 'next/server';
import { getVerifiedCityUserId } from '@/lib/city-session';
import { CityAccessError, withCityTenant } from '@/lib/city-tenant';
import { backstageConfig } from '@/lib/city-backstage';
import { paymentPortalConfig } from '@/lib/city-payment-links';
import { nexiCheckoutConfig } from '@/lib/city-nexi-live';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function GET(req: NextRequest) {
  try {
    const actor = await getVerifiedCityUserId(req);
    if (!actor || process.env.CITY_CRM_ENABLED !== 'true')
      throw new CityAccessError(403, 'Απαιτείται σύνδεση.');
    return await withCityTenant(
      actor,
      req.headers.get('x-city-organization-id'),
      'finance',
      async (db, org, role) => {
        if (!['owner', 'admin'].includes(role)) throw new CityAccessError(403, 'Μόνο για διαχειριστές.');
        const headers = { 'Cache-Control': 'private, no-store' };
        if (req.nextUrl.searchParams.get('export') === 'crm') {
          const clients = (
            await db.query(
              'SELECT id,name,email,phone,city FROM city_crm.clients WHERE organization_id=$1 AND deleted_at IS NULL ORDER BY name,id',
              [org],
            )
          ).rows;
          const leads = (
            await db.query(
              'SELECT id,company_name,city,phone,source,status,client_id FROM city_crm.leads WHERE organization_id=$1 AND deleted_at IS NULL ORDER BY company_name,id',
              [org],
            )
          ).rows;
          return Response.json(
            { at: new Date(), clients, leads },
            {
              headers: {
                ...headers,
                'Content-Disposition': 'attachment; filename="city-contacts.json"',
                'X-Content-Type-Options': 'nosniff',
              },
            },
          );
        }
        const profiles = (
          await db.query(
            'SELECT display_name,call_target FROM city_crm.work_profiles WHERE organization_id=$1 ORDER BY display_name',
            [org],
          )
        ).rows;
        const nexi = nexiCheckoutConfig();
        return Response.json(
          {
            role,
            profiles,
            connections: {
              Backstage: backstageConfig()?.org === org,
              'Website leads':
                process.env.CITY_WEBSITE_LEAD_ENABLED === 'true' &&
                process.env.CITY_WEBSITE_LEAD_ORG === org &&
                !!process.env.CITY_WEBSITE_LEAD_ACTOR &&
                /^[a-f0-9]{64}$/i.test(process.env.CITY_WEBSITE_LEAD_SECRET || ''),
              'Πύλη πληρωμών και προσφορές': paymentPortalConfig()?.org === org,
              'Nexi checkout': nexi?.org === org,
              'ΓΕΜΗ Open Data': !!(await db.query("SELECT 1 FROM city_crm.integration_credentials WHERE organization_id=$1 AND provider='gemi'",[org])).rowCount,
              'Ανάγνωση myDATA':
                process.env.CITY_MYDATA_READ_ENABLED === 'true' &&
                !!(
                  await db.query(
                    "SELECT 1 FROM city_crm.integration_credentials WHERE organization_id=$1 AND provider='mydata'",
                    [org],
                  )
                ).rowCount,
            },
          },
          { headers },
        );
      },
    );
  } catch (e) {
    return Response.json(
      { error: 'Η ενότητα δεν είναι διαθέσιμη.' },
      { status: e instanceof CityAccessError ? e.status : 503 },
    );
  }
}

import type { NextRequest } from 'next/server';
import { leadVCard, type LeadContactFields } from '@/lib/city-lead-vcard';
import { getVerifiedCityUserId } from '@/lib/city-session';
import { CityAccessError, withCityTenant } from '@/lib/city-tenant';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const unavailable = (status: number) => new Response(
  status === 401 ? 'Συνδέσου ξανά στο CITY για να ανοίξεις την επαφή.' : 'Η επαφή δεν είναι διαθέσιμη. Επέστρεψε στα Leads και ανανέωσε τη λίστα.',
  { status, headers },
);

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    if (process.env.CITY_CRM_ENABLED !== 'true') return unavailable(503);
    const user = await getVerifiedCityUserId(req);
    if (!user) return unavailable(401);
    const { id } = await params;
    if (!uuid.test(id)) return unavailable(400);
    const lead = await withCityTenant(user, req.headers.get('x-city-organization-id'), 'read', async (db, org) => {
      const { rows } = await db.query<LeadContactFields>(
        `SELECT l.company_name, l.phone, l.email,
                json_build_object('fullName', w.details->'fullName', 'email', w.details->'email') AS website_details
         FROM city_crm.leads l
         LEFT JOIN city_crm.website_lead_submissions w ON w.organization_id=l.organization_id AND w.lead_id=l.id
         WHERE l.organization_id=$1 AND l.id=$2 AND l.deleted_at IS NULL`,
        [org, id],
      );
      return rows[0];
    });
    if (!lead) return unavailable(404);
    return new Response(leadVCard(lead), {
      headers: {
        ...headers,
        'Content-Type': 'text/vcard; charset=utf-8',
        'Content-Disposition': 'inline; filename="ILUMA-CRM-LEAD.vcf"',
      },
    });
  } catch (error) {
    return unavailable(error instanceof CityAccessError ? error.status : 503);
  }
}

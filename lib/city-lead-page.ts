import 'server-only';
import type { PoolClient } from 'pg';
export async function leadPage(db: PoolClient, org: string, query: string, status: string, offset: number) {
  const {
    rows: [result],
  } = await db.query(
    `WITH filtered AS (
 SELECT l.id,l.client_id,l.company_name,l.city,l.phone,l.source,l.status,l.created_at,l.version
 FROM city_crm.leads l WHERE l.organization_id=$1 AND l.deleted_at IS NULL
 AND ($2='' OR position(lower($2) IN lower(concat_ws(' ',l.company_name,l.city,l.phone,l.source)))>0)
 AND ($3='' OR l.status=$3)
 ), page AS (
 SELECT f.* FROM filtered f ORDER BY f.created_at DESC,f.id LIMIT 100 OFFSET $4
 ), enriched AS (
 SELECT p.*,website.details AS website_details,
 (SELECT max(a.occurred_at) FROM city_crm.activities a WHERE a.organization_id=$1 AND a.lead_id=p.id
 AND a.deleted_at IS NULL AND a.kind IN ('call','message')) AS last_contact,
 (SELECT to_char(min(w.due_at),'YYYY-MM-DD"T"HH24:MI') FROM city_crm.work_items w
 WHERE w.organization_id=$1 AND w.lead_id=p.id AND NOT w.archived AND w.kind='callbacks'
 AND w.stage NOT IN ('Επικοινωνήσαμε','Κλειστή')) AS next_callback
 FROM page p LEFT JOIN city_crm.website_lead_submissions website
 ON website.organization_id=$1 AND website.lead_id=p.id)
 SELECT count(*)::int AS total,count(*) FILTER(WHERE status='to_call')::int AS to_call,
 count(*) FILTER(WHERE status='retry')::int AS retry,count(*) FILTER(WHERE status='booked')::int AS booked,
 coalesce((SELECT json_agg(e ORDER BY e.created_at DESC,e.id) FROM enriched e),'[]') AS leads FROM filtered`,
    [org, query, status, offset],
  );
  return { organization_id: org, ...result, more: offset + 100 < result.total };
}

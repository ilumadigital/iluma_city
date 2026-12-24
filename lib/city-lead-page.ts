import 'server-only';
import type { PoolClient } from 'pg';
export async function leadPage(db: PoolClient, org: string, query: string, status: string, offset: number) {
  const {
    rows: [result],
  } = await db.query(
    `WITH filtered AS (
 SELECT l.id,l.client_id,l.company_name,l.city,l.phone,l.email,l.source,l.status,l.created_at,l.timer_started_at,l.version
 FROM city_crm.leads l WHERE l.organization_id=$1 AND l.deleted_at IS NULL
 AND ($2='' OR l.id::text=$2 OR position(lower($2) IN lower(concat_ws(' ',l.company_name,l.city,l.phone,l.email,l.source)))>0)
 AND ($3='' OR l.status=$3 OR ($3='active' AND l.client_id IS NULL AND l.status IN ('to_call','retry')))
 ), page AS (
 SELECT f.* FROM filtered f ORDER BY coalesce(f.timer_started_at,f.created_at) DESC,f.id LIMIT 100 OFFSET $4
 ), enriched AS (
 SELECT p.*,website.details AS website_details,
 (SELECT CASE WHEN f.cancelled_at IS NULL THEN to_char(f.callback_at,'YYYY-MM-DD"T"HH24:MI') END
 FROM city_crm.lead_followups f WHERE f.organization_id=$1 AND f.lead_id=p.id AND f.callback_at IS NOT NULL
 ORDER BY f.created_at DESC,f.id DESC LIMIT 1) AS callback,
 CASE WHEN p.status='retry' THEN coalesce((
   SELECT max(a.occurred_at) FROM city_crm.activities a
   WHERE a.organization_id=$1 AND a.lead_id=p.id AND a.kind='status_change'
     AND a.outcome='retry' AND a.deleted_at IS NULL
 ),p.timer_started_at,p.created_at) END AS call_started_at,
 EXISTS(SELECT 1 FROM city_crm.work_items w WHERE w.organization_id=$1
   AND (w.lead_id=p.id OR (p.client_id IS NOT NULL AND w.client_id=p.client_id))
   AND w.kind='calendar' AND NOT w.archived AND w.stage NOT IN ('Ακυρώθηκε','Χάθηκε')) AS has_meeting,
 (SELECT coalesce(json_agg(json_build_object('text',a.note,'at',a.occurred_at,'author',wp.display_name) ORDER BY a.occurred_at DESC,a.id),'[]')
    FROM city_crm.activities a LEFT JOIN city_crm.work_profiles wp
    ON wp.organization_id=a.organization_id AND wp.user_id=a.actor_user_id
    WHERE a.organization_id=$1 AND a.lead_id=p.id
    AND a.deleted_at IS NULL AND a.kind='note' AND a.outcome='lead_note') AS notes,
 (SELECT json_build_object('on',c.contact_on,'service',c.service,'url',c.google_url,'activated',c.activated_at IS NOT NULL)
    FROM city_crm.lead_followups c WHERE c.organization_id=$1 AND c.lead_id=p.id AND c.cancelled_at IS NULL AND c.callback_at IS NULL
    ORDER BY c.created_at DESC LIMIT 1) AS contact,
 (SELECT max(a.occurred_at) FROM city_crm.activities a WHERE a.organization_id=$1 AND a.lead_id=p.id
 AND a.deleted_at IS NULL AND a.kind IN ('call','message')) AS last_contact
 FROM page p LEFT JOIN city_crm.website_lead_submissions website
 ON website.organization_id=$1 AND website.lead_id=p.id)
 SELECT count(*)::int AS total,count(*) FILTER(WHERE status='to_call')::int AS to_call,
 count(*) FILTER(WHERE status='retry')::int AS retry,count(*) FILTER(WHERE status='booked')::int AS booked,
 coalesce((SELECT json_agg(e ORDER BY coalesce(e.timer_started_at,e.created_at) DESC,e.id) FROM enriched e),'[]') AS leads FROM filtered`,
    [org, query, status, offset],
  );
  return { organization_id: org, now: Date.now(), ...result, more: offset + 100 < result.total };
}

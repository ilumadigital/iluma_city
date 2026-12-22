import 'server-only';

// One row per agreement, even if several proposals reference it. The navigation
// badge and the financial workspace use exactly the same tenant-scoped state.
export const agreementStatusSql = `
 SELECT a.id, p.id AS source_offer, ar.target IS NOT NULL AS archived,
   CASE WHEN s.target IS NOT NULL THEN coalesce(nullif(btrim(s.detail),''),'Δεν υπάρχει κείμενο αιτήματος.') END AS settlement,
   CASE WHEN ar.target IS NULL AND p.id IS NOT NULL THEN
     CASE WHEN s.target IS NOT NULL THEN 'settlement'
          WHEN a.finalized_at IS NULL THEN 'proposal' END
   END AS attention
 FROM city_crm.financial_agreements a
 LEFT JOIN (
   SELECT DISTINCT ON (agreement_id) agreement_id,id
   FROM city_crm.proposals WHERE organization_id=$1 AND agreement_id IS NOT NULL
   ORDER BY agreement_id,resolved_at DESC,id
 ) p ON p.agreement_id=a.id
 LEFT JOIN city_crm.office_events s ON s.organization_id=a.organization_id AND s.target=a.id
   AND s.kind='settlement' AND s.state='pending'
 LEFT JOIN city_crm.office_events ar ON ar.organization_id=a.organization_id AND ar.target=a.id
   AND ar.kind='archive' AND ar.state='hidden'
 WHERE a.organization_id=$1`;

export const agreementCountSql = `SELECT count(*)::int FROM (${agreementStatusSql}) agreements WHERE attention IS NOT NULL`;

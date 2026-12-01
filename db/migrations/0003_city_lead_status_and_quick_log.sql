-- ILUMA CITY Release 2 — additive, one-time migration.
-- Depends on already-applied 0002. Safe for existing Leads and sessions.
-- Applied transactionally after a production backup by versioned CD.
\set ON_ERROR_STOP on
BEGIN;
DO $$
BEGIN
 IF current_database() !~ '^iluma_city(_[a-z0-9]+)?$' THEN
   RAISE EXCEPTION 'STOP: not a CITY database';
 END IF;
 IF NOT EXISTS (
   SELECT 1 FROM pg_roles WHERE rolname='city_crm_runtime'
      AND NOT rolsuper AND NOT rolbypassrls
 ) THEN
   RAISE EXCEPTION 'STOP: restricted CRM runtime role is missing';
 END IF;
 IF to_regclass('city_crm.leads') IS NULL OR
    to_regclass('city_crm.activities') IS NULL OR
    to_regclass('city_crm.members') IS NULL THEN
   RAISE EXCEPTION 'STOP: CRM foundation not initialized';
 END IF;
END $$;

-- Existing read policy already enforces tenant isolation. Only owner,
-- admin and sales may change a status; retain explicit WITH CHECK.
CREATE POLICY city_leads_update_role ON city_crm.leads
  FOR UPDATE
  USING (
    organization_id = NULLIF(current_setting('app.city_org_id', true),'')::uuid
    AND EXISTS (
      SELECT 1 FROM city_crm.members m
      WHERE m.organization_id = leads.organization_id
        AND m.auth_user_id = current_setting('app.city_user_id',true)
        AND m.role IN ('owner','admin','sales')
    )
  )
  WITH CHECK (
    organization_id = NULLIF(current_setting('app.city_org_id', true),'')::uuid
    AND EXISTS (
      SELECT 1 FROM city_crm.members m
      WHERE m.organization_id = leads.organization_id
        AND m.auth_user_id = current_setting('app.city_user_id',true)
        AND m.role IN ('owner','admin','sales')
    )
  );

-- Minimal column-level write access; no name edits, deletes, client edits,
-- or unbounded UPDATE permission from the application.
GRANT UPDATE (status, updated_at) ON city_crm.leads TO city_crm_runtime;

-- Log entries can be viewed only inside the same tenant RLS context.
GRANT SELECT ON city_crm.activities TO city_crm_runtime;

-- Existing activities FOR ALL policy restricts organization; this extra
-- restrictive policy also enforces an authenticated writable membership.
CREATE POLICY city_activities_write_member ON city_crm.activities
  AS RESTRICTIVE
  FOR INSERT
  WITH CHECK (
    organization_id = NULLIF(current_setting('app.city_org_id',true),'')::uuid
    AND actor_user_id = current_setting('app.city_user_id',true)
    AND EXISTS (
      SELECT 1 FROM city_crm.members m
      WHERE m.organization_id = activities.organization_id
        AND m.auth_user_id = current_setting('app.city_user_id',true)
        AND m.role IN ('owner','admin','sales')
    )
  );

COMMIT;

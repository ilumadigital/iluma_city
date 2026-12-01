-- CITY R4: editable Lead details and soft deletion with immutable audit.
-- Additive, transactional; no removal of existing Leads, sessions or activities.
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
 ) OR to_regclass('city_crm.leads') IS NULL
   OR to_regclass('city_crm.members') IS NULL
   OR to_regclass('city_crm.activities') IS NULL
   OR to_regclass('city_crm.activity_changes') IS NULL THEN
   RAISE EXCEPTION 'STOP: expected restricted CRM R3 foundation';
 END IF;
 IF NOT EXISTS (
   SELECT 1 FROM pg_policies WHERE schemaname='city_crm'
     AND tablename='leads' AND policyname='city_leads_update_role'
 ) THEN RAISE EXCEPTION 'STOP: Lead status update policy missing'; END IF;
END $$;

ALTER TABLE city_crm.leads
  ADD COLUMN version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  ADD COLUMN edited_at timestamptz,
  ADD COLUMN edited_by text,
  ADD COLUMN deleted_at timestamptz,
  ADD COLUMN deleted_by text;

-- Web app may edit only business details, soft-delete metadata and
-- revision number. Status is controlled by the existing status endpoint.
GRANT UPDATE (company_name,city,phone,source,version,edited_at,edited_by,deleted_at,deleted_by)
  ON city_crm.leads TO city_crm_runtime;
-- Explicitly refuse physical Lead DELETE to keep historical activities/FKs.

-- A tombstoned Lead can never be modified again by the restricted app.
-- Applies to old status code too, preventing archived status updates.
CREATE POLICY city_leads_no_archived_updates ON city_crm.leads
  AS RESTRICTIVE FOR UPDATE
  USING (
    organization_id = NULLIF(current_setting('app.city_org_id',true),'')::uuid
    AND deleted_at IS NULL
  )
  WITH CHECK (
    organization_id = NULLIF(current_setting('app.city_org_id',true),'')::uuid
    AND (
      deleted_at IS NULL OR
      (deleted_at IS NOT NULL AND deleted_by = current_setting('app.city_user_id',true))
    )
  );

CREATE TABLE city_crm.lead_changes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  lead_id uuid NOT NULL,
  actor_user_id text NOT NULL,
  action text NOT NULL CHECK (action IN ('edit','delete')),
  request_payload jsonb NOT NULL,
  before_state jsonb NOT NULL,
  after_state jsonb NOT NULL,
  idempotency_key text NOT NULL CHECK (char_length(idempotency_key) BETWEEN 16 AND 128),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id,lead_id)
    REFERENCES city_crm.leads(organization_id,id),
  UNIQUE (organization_id,idempotency_key)
);
CREATE INDEX city_lead_changes_by_lead
  ON city_crm.lead_changes(organization_id,lead_id,created_at DESC);

ALTER TABLE city_crm.lead_changes ENABLE ROW LEVEL SECURITY;
ALTER TABLE city_crm.lead_changes FORCE ROW LEVEL SECURITY;

CREATE POLICY city_lead_changes_read ON city_crm.lead_changes
  FOR SELECT
  USING (organization_id = NULLIF(current_setting('app.city_org_id',true),'')::uuid);

CREATE POLICY city_lead_changes_insert ON city_crm.lead_changes
  FOR INSERT
  WITH CHECK (
    organization_id = NULLIF(current_setting('app.city_org_id',true),'')::uuid
    AND actor_user_id = current_setting('app.city_user_id',true)
    AND EXISTS (
      SELECT 1 FROM city_crm.members m
      WHERE m.organization_id = lead_changes.organization_id
        AND m.auth_user_id = current_setting('app.city_user_id',true)
        AND m.role IN ('owner','admin','sales')
    )
  );

GRANT SELECT, INSERT ON city_crm.lead_changes TO city_crm_runtime;
-- No DELETE/UPDATE privileges on immutable lead audit history.
COMMIT;

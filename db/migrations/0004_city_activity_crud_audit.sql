-- CITY R3: Quick Log editing + soft deletion with immutable audit changes.
-- Additive, one-time migration: existing leads, auth sessions and activities survive.
-- Never use the privileged DB role as the web-app runtime.
\set ON_ERROR_STOP on
BEGIN;
DO $$
BEGIN
 IF current_database() !~ '^iluma_city(_[a-z0-9]+)?$' THEN
   RAISE EXCEPTION 'STOP: not a CITY database';
 END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='city_crm_runtime'
                   AND NOT rolsuper AND NOT rolbypassrls)
    OR to_regclass('city_crm.activities') IS NULL
    OR to_regclass('city_crm.members') IS NULL THEN
   RAISE EXCEPTION 'STOP: CRM R2 foundation is missing';
 END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_policies
                WHERE schemaname='city_crm' AND policyname='city_activities_write_member') THEN
   RAISE EXCEPTION 'STOP: R2 activity policy missing';
 END IF;
END $$;

ALTER TABLE city_crm.activities
  ADD COLUMN version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  ADD COLUMN edited_at timestamptz,
  ADD COLUMN edited_by text,
  ADD COLUMN deleted_at timestamptz,
  ADD COLUMN deleted_by text;

-- No physical deletes for CRM app: keep an auditable tombstone.
GRANT UPDATE (lead_id,kind,outcome,note,version,edited_at,edited_by,deleted_at,deleted_by)
  ON city_crm.activities TO city_crm_runtime;

-- Existing FOR ALL tenant policy is permissive: this RESTRICTIVE UPDATE
-- policy ensures only a writable organization member may update manual logs.
-- Status-change audit entries remain immutable for the application.
CREATE POLICY city_activities_update_member ON city_crm.activities
  AS RESTRICTIVE FOR UPDATE
  USING (
    organization_id = NULLIF(current_setting('app.city_org_id',true),'')::uuid
    AND kind IN ('call','message')
    AND deleted_at IS NULL
    AND EXISTS (
      SELECT 1 FROM city_crm.members m
      WHERE m.organization_id = activities.organization_id
        AND m.auth_user_id = current_setting('app.city_user_id',true)
        AND m.role IN ('owner','admin','sales')
    )
  )
  WITH CHECK (
    organization_id = NULLIF(current_setting('app.city_org_id',true),'')::uuid
    AND kind IN ('call','message')
    AND EXISTS (
      SELECT 1 FROM city_crm.members m
      WHERE m.organization_id = activities.organization_id
        AND m.auth_user_id = current_setting('app.city_user_id',true)
        AND m.role IN ('owner','admin','sales')
    )
  );

-- Tie audit rows to the same organization as their parent activity.
ALTER TABLE city_crm.activities
  ADD CONSTRAINT city_activities_org_id_unique UNIQUE (organization_id,id);

CREATE TABLE city_crm.activity_changes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES city_crm.organizations(id),
  activity_id uuid NOT NULL,
  actor_user_id text NOT NULL,
  action text NOT NULL CHECK (action IN ('edit','delete')),
  request_payload jsonb NOT NULL,
  before_state jsonb NOT NULL,
  after_state jsonb NOT NULL,
  idempotency_key text NOT NULL CHECK (char_length(idempotency_key) BETWEEN 16 AND 128),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id,activity_id) REFERENCES city_crm.activities(organization_id,id),
  UNIQUE (organization_id,idempotency_key)
);
CREATE INDEX city_activity_changes_by_activity
  ON city_crm.activity_changes(organization_id,activity_id,created_at DESC);

ALTER TABLE city_crm.activity_changes ENABLE ROW LEVEL SECURITY;
ALTER TABLE city_crm.activity_changes FORCE ROW LEVEL SECURITY;

CREATE POLICY city_activity_changes_read ON city_crm.activity_changes
  FOR SELECT
  USING (
    organization_id = NULLIF(current_setting('app.city_org_id',true),'')::uuid
  );

CREATE POLICY city_activity_changes_insert ON city_crm.activity_changes
  FOR INSERT
  WITH CHECK (
    organization_id = NULLIF(current_setting('app.city_org_id',true),'')::uuid
    AND actor_user_id = current_setting('app.city_user_id',true)
    AND EXISTS (
      SELECT 1 FROM city_crm.members m
      WHERE m.organization_id = activity_changes.organization_id
        AND m.auth_user_id = current_setting('app.city_user_id',true)
        AND m.role IN ('owner','admin','sales')
    )
  );

GRANT SELECT, INSERT ON city_crm.activity_changes TO city_crm_runtime;
-- Intentionally no DELETE or UPDATE grants on activity_changes.
COMMIT;

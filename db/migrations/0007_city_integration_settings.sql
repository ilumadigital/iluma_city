-- CITY R7: organization-scoped encrypted integration credentials + metadata-only audit.
-- Incremental, transactional, no changes to legacy auth tables, Leads or Clients.
\set ON_ERROR_STOP on
BEGIN;
DO $$
BEGIN
 IF current_database() !~ '^iluma_city(_[a-z0-9]+)?$'
   OR to_regclass('city_crm.organizations') IS NULL
   OR to_regclass('city_crm.members') IS NULL
   OR to_regclass('city_crm.client_changes') IS NULL
   OR NOT EXISTS (
      SELECT 1 FROM pg_roles WHERE rolname='city_crm_runtime'
      AND NOT rolsuper AND NOT rolbypassrls
   )
 THEN RAISE EXCEPTION 'STOP: CITY R6 prerequisite or restricted CRM role missing'; END IF;
END $$;

CREATE TABLE city_crm.integration_credentials (
  organization_id uuid NOT NULL REFERENCES city_crm.organizations(id),
  provider text NOT NULL CHECK (provider IN ('mydata')),
  encrypted_payload text NOT NULL CHECK (char_length(encrypted_payload) BETWEEN 40 AND 8192),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text NOT NULL,
  PRIMARY KEY (organization_id,provider)
);
ALTER TABLE city_crm.integration_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE city_crm.integration_credentials FORCE ROW LEVEL SECURITY;

CREATE POLICY city_integration_credentials_owner_select ON city_crm.integration_credentials
  FOR SELECT USING (
    organization_id = NULLIF(current_setting('app.city_org_id',true),'')::uuid
    AND EXISTS (
      SELECT 1 FROM city_crm.members m
      WHERE m.organization_id = integration_credentials.organization_id
        AND m.auth_user_id = current_setting('app.city_user_id',true)
        AND m.role IN ('owner','admin')
    )
  );
CREATE POLICY city_integration_credentials_owner_insert ON city_crm.integration_credentials
  FOR INSERT WITH CHECK (
    organization_id = NULLIF(current_setting('app.city_org_id',true),'')::uuid
    AND updated_by = current_setting('app.city_user_id',true)
    AND EXISTS (
      SELECT 1 FROM city_crm.members m
      WHERE m.organization_id = integration_credentials.organization_id
        AND m.auth_user_id = current_setting('app.city_user_id',true)
        AND m.role IN ('owner','admin')
    )
  );
CREATE POLICY city_integration_credentials_owner_update ON city_crm.integration_credentials
  FOR UPDATE
  USING (
    organization_id = NULLIF(current_setting('app.city_org_id',true),'')::uuid
    AND EXISTS (
      SELECT 1 FROM city_crm.members m
      WHERE m.organization_id = integration_credentials.organization_id
        AND m.auth_user_id = current_setting('app.city_user_id',true)
        AND m.role IN ('owner','admin')
    )
  )
  WITH CHECK (
    organization_id = NULLIF(current_setting('app.city_org_id',true),'')::uuid
    AND updated_by = current_setting('app.city_user_id',true)
    AND EXISTS (
      SELECT 1 FROM city_crm.members m
      WHERE m.organization_id = integration_credentials.organization_id
        AND m.auth_user_id = current_setting('app.city_user_id',true)
        AND m.role IN ('owner','admin')
    )
  );
GRANT SELECT ON city_crm.integration_credentials TO city_crm_runtime;
GRANT INSERT (organization_id,provider,encrypted_payload,updated_by)
  ON city_crm.integration_credentials TO city_crm_runtime;
GRANT UPDATE (encrypted_payload,updated_at,updated_by)
  ON city_crm.integration_credentials TO city_crm_runtime;

-- This event log records only actor/time/action, NEVER keys or decrypted values.
CREATE TABLE city_crm.integration_credential_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES city_crm.organizations(id),
  provider text NOT NULL CHECK (provider IN ('mydata')),
  actor_user_id text NOT NULL,
  event_type text NOT NULL CHECK (event_type IN ('configured','rotated')),
  occurred_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE city_crm.integration_credential_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE city_crm.integration_credential_events FORCE ROW LEVEL SECURITY;
CREATE POLICY city_integration_credential_events_select ON city_crm.integration_credential_events
  FOR SELECT USING (
    organization_id = NULLIF(current_setting('app.city_org_id',true),'')::uuid
    AND EXISTS (
      SELECT 1 FROM city_crm.members m
      WHERE m.organization_id = integration_credential_events.organization_id
        AND m.auth_user_id = current_setting('app.city_user_id',true)
        AND m.role IN ('owner','admin')
    )
  );
CREATE POLICY city_integration_credential_events_insert ON city_crm.integration_credential_events
  FOR INSERT WITH CHECK (
    organization_id = NULLIF(current_setting('app.city_org_id',true),'')::uuid
    AND actor_user_id = current_setting('app.city_user_id',true)
    AND EXISTS (
      SELECT 1 FROM city_crm.members m
      WHERE m.organization_id = integration_credential_events.organization_id
        AND m.auth_user_id = current_setting('app.city_user_id',true)
        AND m.role IN ('owner','admin')
    )
  );
GRANT SELECT ON city_crm.integration_credential_events TO city_crm_runtime;
GRANT INSERT (organization_id,provider,actor_user_id,event_type)
  ON city_crm.integration_credential_events TO city_crm_runtime;
COMMIT;

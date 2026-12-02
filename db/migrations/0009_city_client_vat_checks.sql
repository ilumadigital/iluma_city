\set ON_ERROR_STOP on
BEGIN;

CREATE TABLE city_crm.client_vat_checks (
  organization_id uuid NOT NULL REFERENCES city_crm.organizations(id),
  provider text NOT NULL CHECK (provider IN ('vies', 'bizlist')),
  subject_key text NOT NULL CHECK (subject_key ~ '^[0-9a-f]{64}$'),
  request_id uuid NOT NULL,
  requested_at timestamptz NOT NULL DEFAULT now(),
  result jsonb CHECK (result IS NULL OR (jsonb_typeof(result) = 'object' AND octet_length(result::text) <= 8192)),
  PRIMARY KEY (organization_id, provider, subject_key)
);

ALTER TABLE city_crm.client_vat_checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE city_crm.client_vat_checks FORCE ROW LEVEL SECURITY;

CREATE POLICY city_client_vat_checks_admin ON city_crm.client_vat_checks
  FOR ALL USING (
    organization_id = NULLIF(current_setting('app.city_org_id', true), '')::uuid
    AND EXISTS (
      SELECT 1 FROM city_crm.members m
      WHERE m.organization_id = client_vat_checks.organization_id
        AND m.auth_user_id = current_setting('app.city_user_id', true)
        AND m.role IN ('owner', 'admin')
    )
  );

GRANT SELECT ON city_crm.client_vat_checks TO city_crm_runtime;
GRANT INSERT (organization_id, provider, subject_key, request_id)
  ON city_crm.client_vat_checks TO city_crm_runtime;
GRANT UPDATE (request_id, requested_at, result) ON city_crm.client_vat_checks TO city_crm_runtime;
COMMIT;

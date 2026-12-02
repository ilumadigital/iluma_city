\set ON_ERROR_STOP on
BEGIN;

ALTER TABLE city_crm.client_vat_checks DROP CONSTRAINT client_vat_checks_provider_check;
-- Preserve any historical lookup rows while accepting only the current providers.
ALTER TABLE city_crm.client_vat_checks ADD CONSTRAINT client_vat_checks_provider_check
  CHECK (provider IN ('vies', 'gemi')) NOT VALID;
CREATE UNIQUE INDEX city_client_vat_check_request ON city_crm.client_vat_checks (organization_id, request_id);

ALTER TABLE city_crm.client_billing_profiles
  ALTER COLUMN timologio_customer_code DROP NOT NULL,
  ADD COLUMN registry_source text CHECK (registry_source IN ('gemi', 'vies')),
  ADD COLUMN registry_data jsonb CHECK (registry_data IS NULL OR
    (jsonb_typeof(registry_data) = 'object' AND octet_length(registry_data::text) <= 8192)),
  ADD CONSTRAINT city_client_billing_has_source CHECK (timologio_customer_code IS NOT NULL OR registry_source IS NOT NULL);

CREATE POLICY city_client_billing_admin_update ON city_crm.client_billing_profiles
  FOR UPDATE USING (
    organization_id = NULLIF(current_setting('app.city_org_id', true), '')::uuid
    AND EXISTS (
      SELECT 1 FROM city_crm.members m
      WHERE m.organization_id = client_billing_profiles.organization_id
        AND m.auth_user_id = current_setting('app.city_user_id', true)
        AND m.role IN ('owner', 'admin')
    )
    AND EXISTS (
      SELECT 1 FROM city_crm.clients c
      WHERE c.organization_id = client_billing_profiles.organization_id
        AND c.id = client_billing_profiles.client_id AND c.deleted_at IS NULL
    )
  );
GRANT UPDATE (billing_address, registry_source, registry_data)
  ON city_crm.client_billing_profiles TO city_crm_runtime;
COMMIT;

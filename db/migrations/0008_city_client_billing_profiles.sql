\set ON_ERROR_STOP on
BEGIN;

CREATE TABLE city_crm.client_billing_profiles (
  organization_id uuid NOT NULL,
  client_id uuid NOT NULL,
  timologio_customer_code text NOT NULL CHECK (char_length(timologio_customer_code) BETWEEN 1 AND 64),
  vat_country text CHECK (vat_country ~ '^[A-Z]{2}$'),
  vat_number text CHECK (vat_number ~ '^[A-Z0-9]{2,32}$' AND vat_number !~ '^0+$'),
  billing_address text CHECK (char_length(billing_address) <= 300),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (vat_country IS DISTINCT FROM 'GR' OR vat_number ~ '^[0-9]{9}$'),
  PRIMARY KEY (organization_id, client_id),
  UNIQUE (organization_id, timologio_customer_code),
  UNIQUE (organization_id, vat_country, vat_number),
  FOREIGN KEY (organization_id, client_id) REFERENCES city_crm.clients(organization_id, id)
);

ALTER TABLE city_crm.client_billing_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE city_crm.client_billing_profiles FORCE ROW LEVEL SECURITY;

CREATE POLICY city_client_billing_admin_read ON city_crm.client_billing_profiles
  FOR SELECT USING (
    organization_id = NULLIF(current_setting('app.city_org_id', true), '')::uuid
    AND EXISTS (
      SELECT 1 FROM city_crm.members m
      WHERE m.organization_id = client_billing_profiles.organization_id
        AND m.auth_user_id = current_setting('app.city_user_id', true)
        AND m.role IN ('owner', 'admin')
    )
  );

CREATE POLICY city_client_billing_admin_insert ON city_crm.client_billing_profiles
  FOR INSERT WITH CHECK (
    organization_id = NULLIF(current_setting('app.city_org_id', true), '')::uuid
    AND created_by = current_setting('app.city_user_id', true)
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

GRANT SELECT, INSERT ON city_crm.client_billing_profiles TO city_crm_runtime;
COMMIT;

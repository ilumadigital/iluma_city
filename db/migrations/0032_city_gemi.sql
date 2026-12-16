\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout='5s';
DO $$ BEGIN
 IF current_database() !~ '^iluma_city(_[a-z0-9]+)?$' THEN
   RAISE EXCEPTION 'STOP: not a CITY database';
 END IF;
END $$;
ALTER TABLE city_crm.integration_credentials
 DROP CONSTRAINT city_integration_credentials_provider,
 ADD CONSTRAINT city_integration_credentials_provider CHECK (provider IN ('mydata','gateway_staging','gemi'));
ALTER TABLE city_crm.integration_credential_events
 DROP CONSTRAINT city_integration_credential_events_provider,
 ADD CONSTRAINT city_integration_credential_events_provider CHECK (provider IN ('mydata','gateway_staging','gemi'));
-- Shared provider quota: only timestamps, no company data or secrets.
CREATE TABLE city_crm.gemi_rate_limit (
 singleton boolean PRIMARY KEY CHECK (singleton),
 calls timestamptz[] NOT NULL DEFAULT '{}' CHECK (cardinality(calls)<=8)
);
INSERT INTO city_crm.gemi_rate_limit(singleton) VALUES (true);
ALTER TABLE city_crm.gemi_rate_limit ENABLE ROW LEVEL SECURITY;
ALTER TABLE city_crm.gemi_rate_limit FORCE ROW LEVEL SECURITY;
CREATE POLICY gemi_rate_admin ON city_crm.gemi_rate_limit FOR ALL
 USING (EXISTS (SELECT 1 FROM city_crm.members m WHERE m.organization_id=NULLIF(current_setting('app.city_org_id',true),'')::uuid AND m.auth_user_id=current_setting('app.city_user_id',true) AND m.role IN ('owner','admin')))
 WITH CHECK (EXISTS (SELECT 1 FROM city_crm.members m WHERE m.organization_id=NULLIF(current_setting('app.city_org_id',true),'')::uuid AND m.auth_user_id=current_setting('app.city_user_id',true) AND m.role IN ('owner','admin')));
GRANT SELECT ON city_crm.gemi_rate_limit TO city_crm_runtime;
GRANT UPDATE(calls) ON city_crm.gemi_rate_limit TO city_crm_runtime;
COMMIT;

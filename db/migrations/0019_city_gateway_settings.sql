\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout='5s';

DO $$
BEGIN
  IF current_database() NOT IN ('iluma_city','iluma_city_test') THEN
    RAISE EXCEPTION 'STOP: not a CITY database';
  END IF;
END $$;

ALTER TABLE city_crm.integration_credentials
  DROP CONSTRAINT integration_credentials_provider_check,
  ADD CONSTRAINT city_integration_credentials_provider
    CHECK (provider IN ('mydata','gateway_staging'));

ALTER TABLE city_crm.integration_credential_events
  DROP CONSTRAINT integration_credential_events_provider_check,
  ADD CONSTRAINT city_integration_credential_events_provider
    CHECK (provider IN ('mydata','gateway_staging'));

COMMIT;

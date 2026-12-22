\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout='5s';

-- Retain the existing unique organization / country / VAT and all role policies.
-- Manual entries can later be enriched by a successful official registry import.
ALTER TABLE city_crm.client_billing_profiles
  DROP CONSTRAINT client_billing_profiles_registry_source_check,
  ADD CONSTRAINT city_billing_registry_or_manual CHECK (
    registry_source IN ('gemi','vies') OR
    (registry_source='manual' AND registry_data IS NULL AND vat_number IS NOT NULL AND vat_country IS NOT NULL)
  );
COMMIT;

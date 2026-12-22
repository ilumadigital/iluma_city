BEGIN;
SET LOCAL lock_timeout='5s';

-- NULL keeps existing agreements and manual adjustments at their recorded amounts.
ALTER TABLE city_crm.financial_agreements ADD COLUMN vat_rate_bps smallint
 CHECK (vat_rate_bps BETWEEN 0 AND 10000);
GRANT UPDATE(vat_rate_bps) ON city_crm.financial_agreements TO city_crm_runtime;
COMMIT;

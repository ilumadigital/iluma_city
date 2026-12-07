\set ON_ERROR_STOP on
BEGIN;
ALTER TABLE city_crm.invoice_receipts ADD COLUMN batch_id uuid;
CREATE UNIQUE INDEX city_invoice_receipts_batch_mark
  ON city_crm.invoice_receipts (organization_id,batch_id,invoice_mark) WHERE batch_id IS NOT NULL;
GRANT INSERT (batch_id) ON city_crm.invoice_receipts TO city_crm_runtime;
COMMIT;

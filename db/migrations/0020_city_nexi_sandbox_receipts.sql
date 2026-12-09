BEGIN;
SET LOCAL lock_timeout='5s';

CREATE TABLE city_crm.nexi_sandbox_receipts (
  organization_id uuid NOT NULL,
  order_id text NOT NULL CHECK (order_id ~ '^CT[a-f0-9]{24}$'),
  document_id uuid NOT NULL,
  amount_cents integer NOT NULL CHECK (amount_cents BETWEEN 1 AND 10000),
  operation_id text NOT NULL CHECK (char_length(operation_id) BETWEEN 1 AND 80),
  recipient text NOT NULL,
  from_address text NOT NULL,
  pdf bytea NOT NULL,
  first_attempt_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  provider_id text,
  PRIMARY KEY (organization_id,order_id),
  FOREIGN KEY (organization_id,document_id)
    REFERENCES city_crm.financial_documents(organization_id,id)
);

ALTER TABLE city_crm.nexi_sandbox_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE city_crm.nexi_sandbox_receipts FORCE ROW LEVEL SECURITY;
CREATE POLICY nexi_sandbox_receipt_admin ON city_crm.nexi_sandbox_receipts
  USING (
    organization_id::text=current_setting('app.city_org_id',true) AND EXISTS (
      SELECT 1 FROM city_crm.members m
      WHERE m.organization_id=nexi_sandbox_receipts.organization_id
        AND m.auth_user_id=current_setting('app.city_user_id',true)
        AND m.role IN ('owner','admin')
    )
  );

GRANT SELECT, INSERT ON city_crm.nexi_sandbox_receipts TO city_crm_runtime;
GRANT UPDATE (sent_at,provider_id) ON city_crm.nexi_sandbox_receipts TO city_crm_runtime;
COMMIT;

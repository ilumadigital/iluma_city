\set ON_ERROR_STOP on
BEGIN;

CREATE TABLE city_crm.invoice_receipts (
  organization_id uuid NOT NULL REFERENCES city_crm.organizations(id),
  id uuid NOT NULL,
  client_id uuid NOT NULL,
  invoice_mark text NOT NULL CHECK (invoice_mark ~ '^[1-9][0-9]{0,19}$'),
  amount_cents bigint NOT NULL CHECK (amount_cents BETWEEN 1 AND 999999999999999),
  received_on date NOT NULL,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  voided_at timestamptz,
  voided_by text,
  CHECK ((voided_at IS NULL) = (voided_by IS NULL)),
  PRIMARY KEY (organization_id,id),
  FOREIGN KEY (organization_id,client_id) REFERENCES city_crm.clients(organization_id,id)
);
CREATE INDEX city_invoice_receipts_mark ON city_crm.invoice_receipts (organization_id,invoice_mark);
ALTER TABLE city_crm.invoice_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE city_crm.invoice_receipts FORCE ROW LEVEL SECURITY;

CREATE POLICY city_invoice_receipts_admin_read ON city_crm.invoice_receipts
  FOR SELECT USING (
    organization_id = NULLIF(current_setting('app.city_org_id',true),'')::uuid
    AND EXISTS (SELECT 1 FROM city_crm.members m
      WHERE m.organization_id=invoice_receipts.organization_id AND m.auth_user_id=current_setting('app.city_user_id',true)
      AND m.role IN ('owner','admin'))
  );
CREATE POLICY city_invoice_receipts_admin_insert ON city_crm.invoice_receipts
  FOR INSERT WITH CHECK (
    organization_id = NULLIF(current_setting('app.city_org_id',true),'')::uuid
    AND created_by=current_setting('app.city_user_id',true) AND voided_at IS NULL
    AND EXISTS (SELECT 1 FROM city_crm.members m
      WHERE m.organization_id=invoice_receipts.organization_id AND m.auth_user_id=current_setting('app.city_user_id',true)
      AND m.role IN ('owner','admin'))
  );
CREATE POLICY city_invoice_receipts_admin_void ON city_crm.invoice_receipts
  FOR UPDATE USING (
    organization_id = NULLIF(current_setting('app.city_org_id',true),'')::uuid AND voided_at IS NULL
    AND EXISTS (SELECT 1 FROM city_crm.members m
      WHERE m.organization_id=invoice_receipts.organization_id AND m.auth_user_id=current_setting('app.city_user_id',true)
      AND m.role IN ('owner','admin'))
  ) WITH CHECK (
    organization_id = NULLIF(current_setting('app.city_org_id',true),'')::uuid
    AND voided_at IS NOT NULL AND voided_by=current_setting('app.city_user_id',true)
  );
GRANT SELECT ON city_crm.invoice_receipts TO city_crm_runtime;
GRANT INSERT (organization_id,id,client_id,invoice_mark,amount_cents,received_on,created_by)
  ON city_crm.invoice_receipts TO city_crm_runtime;
GRANT UPDATE (voided_at,voided_by) ON city_crm.invoice_receipts TO city_crm_runtime;
COMMIT;

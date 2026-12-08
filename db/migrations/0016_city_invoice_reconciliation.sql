\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout='5s';

DO $$
BEGIN
  IF current_database() NOT IN ('iluma_city','iluma_city_test') THEN
    RAISE EXCEPTION 'STOP: not a CITY database';
  END IF;
END $$;

CREATE TABLE city_crm.financial_invoice_allocations (
  organization_id uuid NOT NULL,
  client_id uuid NOT NULL,
  payment_id uuid NOT NULL,
  id uuid NOT NULL,
  currency text NOT NULL DEFAULT 'EUR' CHECK (currency='EUR'),
  invoice_mark text NOT NULL CHECK (invoice_mark ~ '^[1-9][0-9]{0,19}$'),
  amount_cents bigint NOT NULL CHECK (amount_cents BETWEEN 1 AND 999999999999999),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  voided_at timestamptz,
  voided_by text,
  void_reason text,
  CHECK ((voided_at IS NULL AND voided_by IS NULL AND void_reason IS NULL) OR
         (voided_at IS NOT NULL AND voided_by IS NOT NULL AND char_length(void_reason)>0)),
  PRIMARY KEY (organization_id,id),
  FOREIGN KEY (organization_id,client_id,payment_id,currency)
    REFERENCES city_crm.financial_payments(organization_id,client_id,id,currency)
);
CREATE INDEX city_financial_invoice_mark ON city_crm.financial_invoice_allocations (organization_id,invoice_mark);
CREATE INDEX city_financial_invoice_payment ON city_crm.financial_invoice_allocations (organization_id,payment_id) WHERE voided_at IS NULL;
CREATE INDEX city_financial_invoice_client ON city_crm.financial_invoice_allocations (organization_id,client_id);

ALTER TABLE city_crm.financial_invoice_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE city_crm.financial_invoice_allocations FORCE ROW LEVEL SECURITY;

DO $$
DECLARE
  access_check text := $policy$
    organization_id = NULLIF(current_setting('app.city_org_id',true),'')::uuid
    AND EXISTS (
      SELECT 1 FROM city_crm.members m
      WHERE m.organization_id = financial_invoice_allocations.organization_id
        AND m.auth_user_id = current_setting('app.city_user_id',true)
        AND m.role IN ('owner','admin')
    )
  $policy$;
BEGIN
  EXECUTE format('CREATE POLICY financial_invoice_read ON city_crm.financial_invoice_allocations FOR SELECT USING (%s)',access_check);
  EXECUTE format('CREATE POLICY financial_invoice_write ON city_crm.financial_invoice_allocations FOR INSERT WITH CHECK (%s AND created_by=current_setting(''app.city_user_id'',true) AND voided_at IS NULL)',access_check);
  EXECUTE format('CREATE POLICY financial_invoice_void ON city_crm.financial_invoice_allocations FOR UPDATE USING (%s AND voided_at IS NULL) WITH CHECK (%s AND voided_at IS NOT NULL AND voided_by=current_setting(''app.city_user_id'',true))',access_check,access_check);
END $$;

GRANT SELECT, INSERT ON city_crm.financial_invoice_allocations TO city_crm_runtime;
GRANT UPDATE (voided_at,voided_by,void_reason) ON city_crm.financial_invoice_allocations TO city_crm_runtime;
COMMIT;

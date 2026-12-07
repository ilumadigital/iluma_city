\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
  IF current_database() NOT IN ('iluma_city','iluma_city_test') THEN
    RAISE EXCEPTION 'STOP: not a CITY database';
  END IF;
END $$;

CREATE TABLE city_crm.financial_agreements (
  organization_id uuid NOT NULL,
  client_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 160),
  category text NOT NULL,
  description text NOT NULL,
  offer_reference text NOT NULL,
  agreed_on date NOT NULL,
  starts_on date,
  ends_on date,
  notes text NOT NULL,
  recipient_email text,
  currency text NOT NULL CHECK (currency IN ('EUR','GBP','USD')),
  net_cents bigint NOT NULL CHECK (net_cents BETWEEN 0 AND 999999999999999),
  vat_cents bigint NOT NULL CHECK (vat_cents BETWEEN 0 AND 999999999999999),
  total_cents bigint NOT NULL CHECK (total_cents BETWEEN 1 AND 999999999999999 AND total_cents=net_cents+vat_cents),
  vat_included boolean NOT NULL,
  draft_plan jsonb NOT NULL CHECK (jsonb_typeof(draft_plan)='array'),
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  finalized_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_on IS NULL OR starts_on IS NULL OR ends_on>=starts_on),
  PRIMARY KEY (organization_id,id),
  UNIQUE (organization_id,client_id,id,currency),
  FOREIGN KEY (organization_id,client_id) REFERENCES city_crm.clients(organization_id,id)
);
CREATE INDEX city_agreements_tenant_created ON city_crm.financial_agreements (organization_id,created_at DESC,id DESC);
CREATE INDEX city_agreements_client_created ON city_crm.financial_agreements (organization_id,client_id,created_at DESC,id DESC);

CREATE TABLE city_crm.financial_receivables (
  organization_id uuid NOT NULL,
  client_id uuid NOT NULL,
  agreement_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  ordinal smallint NOT NULL CHECK (ordinal BETWEEN 1 AND 100),
  label text NOT NULL,
  amount_cents bigint NOT NULL CHECK (amount_cents BETWEEN 1 AND 999999999999999),
  currency text NOT NULL,
  due_on date,
  activate_on date,
  milestone text NOT NULL,
  description text NOT NULL,
  notes text NOT NULL,
  PRIMARY KEY (organization_id,id),
  UNIQUE (organization_id,client_id,id,currency),
  UNIQUE (organization_id,agreement_id,ordinal),
  FOREIGN KEY (organization_id,client_id,agreement_id,currency)
    REFERENCES city_crm.financial_agreements(organization_id,client_id,id,currency)
);
CREATE INDEX city_financial_receivables_activates ON city_crm.financial_receivables (organization_id,activate_on) WHERE activate_on IS NOT NULL;

CREATE TABLE city_crm.financial_payment_requests (
  organization_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  receivable_id uuid NOT NULL,
  issued_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id,id),
  UNIQUE (organization_id,receivable_id),
  FOREIGN KEY (organization_id,receivable_id) REFERENCES city_crm.financial_receivables(organization_id,id)
);

CREATE TABLE city_crm.financial_payments (
  organization_id uuid NOT NULL,
  client_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  currency text NOT NULL CHECK (currency IN ('EUR','GBP','USD')),
  amount_cents bigint NOT NULL CHECK (amount_cents BETWEEN 1 AND 999999999999999),
  received_on date NOT NULL,
  method text NOT NULL CHECK (method IN ('bank_transfer','cash','other')),
  reference text NOT NULL,
  notes text NOT NULL,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  reversed_payment_id uuid,
  CHECK (reversed_payment_id IS DISTINCT FROM id),
  PRIMARY KEY (organization_id,id),
  UNIQUE (organization_id,client_id,id,currency),
  UNIQUE (organization_id,reversed_payment_id),
  FOREIGN KEY (organization_id,client_id) REFERENCES city_crm.clients(organization_id,id),
  FOREIGN KEY (organization_id,client_id,reversed_payment_id,currency)
    REFERENCES city_crm.financial_payments(organization_id,client_id,id,currency)
);
CREATE INDEX city_financial_payments_client_created
  ON city_crm.financial_payments (organization_id,client_id,created_at DESC,id DESC);

CREATE TABLE city_crm.financial_allocations (
  organization_id uuid NOT NULL,
  client_id uuid NOT NULL,
  currency text NOT NULL,
  payment_id uuid NOT NULL,
  receivable_id uuid NOT NULL,
  amount_cents bigint NOT NULL CHECK (amount_cents BETWEEN 1 AND 999999999999999),
  PRIMARY KEY (organization_id,payment_id,receivable_id),
  FOREIGN KEY (organization_id,client_id,payment_id,currency)
    REFERENCES city_crm.financial_payments(organization_id,client_id,id,currency),
  FOREIGN KEY (organization_id,client_id,receivable_id,currency)
    REFERENCES city_crm.financial_receivables(organization_id,client_id,id,currency)
);
CREATE INDEX city_financial_allocations_receivable ON city_crm.financial_allocations (organization_id,receivable_id);

CREATE TABLE city_crm.financial_changes (
  organization_id uuid NOT NULL,
  actor_user_id text NOT NULL,
  idempotency_key uuid NOT NULL,
  client_id uuid NOT NULL,
  agreement_id uuid,
  action text NOT NULL,
  request_hash text NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
  before_state jsonb NOT NULL,
  after_state jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id,actor_user_id,idempotency_key),
  FOREIGN KEY (organization_id,client_id) REFERENCES city_crm.clients (organization_id,id),
  FOREIGN KEY (organization_id,agreement_id) REFERENCES city_crm.financial_agreements (organization_id,id)
);
CREATE INDEX city_financial_changes_agreement ON city_crm.financial_changes (organization_id,agreement_id,created_at DESC);

DO $$
DECLARE
  relation text;
  access_check text := $policy$
    organization_id = NULLIF(current_setting('app.city_org_id',true),'')::uuid
    AND EXISTS (
      SELECT 1 FROM city_crm.members m
      WHERE m.organization_id = %I.organization_id
        AND m.auth_user_id = current_setting('app.city_user_id',true)
        AND m.role IN ('owner','admin','finance')
    )
  $policy$;
BEGIN
  FOREACH relation IN ARRAY ARRAY[
    'financial_agreements','financial_receivables','financial_payment_requests',
    'financial_payments','financial_allocations','financial_changes'
  ] LOOP
    EXECUTE format('ALTER TABLE city_crm.%I ENABLE ROW LEVEL SECURITY',relation);
    EXECUTE format('ALTER TABLE city_crm.%I FORCE ROW LEVEL SECURITY',relation);
    EXECUTE format('CREATE POLICY financial_read ON city_crm.%I FOR SELECT USING (%s)',relation,format(access_check,relation));
    EXECUTE format('CREATE POLICY financial_insert ON city_crm.%I FOR INSERT WITH CHECK (%s%s)',
      relation,format(access_check,relation),
      CASE relation WHEN 'financial_payments' THEN ' AND created_by=current_setting(''app.city_user_id'',true)'
                    WHEN 'financial_changes' THEN ' AND actor_user_id=current_setting(''app.city_user_id'',true)'
                    ELSE '' END);
    EXECUTE format('GRANT SELECT, INSERT ON city_crm.%I TO city_crm_runtime',relation);
  END LOOP;
  EXECUTE format('CREATE POLICY financial_update ON city_crm.financial_agreements FOR UPDATE USING (%s) WITH CHECK (%s)',
    format(access_check,'financial_agreements'),format(access_check,'financial_agreements'));
  EXECUTE format('CREATE POLICY financial_update ON city_crm.financial_allocations FOR UPDATE USING (%s) WITH CHECK (%s)',
    format(access_check,'financial_allocations'),format(access_check,'financial_allocations'));
END $$;

GRANT UPDATE (title,category,description,offer_reference,agreed_on,starts_on,ends_on,notes,recipient_email,
  currency,net_cents,vat_cents,total_cents,vat_included,draft_plan,version,finalized_at)
  ON city_crm.financial_agreements TO city_crm_runtime;
GRANT UPDATE (amount_cents) ON city_crm.financial_allocations TO city_crm_runtime;
COMMIT;

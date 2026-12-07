\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout='5s';

DO $$
BEGIN
  IF current_database() NOT IN ('iluma_city','iluma_city_test') THEN
    RAISE EXCEPTION 'STOP: not a CITY database';
  END IF;
END $$;

CREATE TABLE city_crm.financial_subscriptions (
  organization_id uuid NOT NULL,
  client_id uuid NOT NULL,
  id uuid NOT NULL,
  title text NOT NULL,
  category text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('domain','hosting','recurring')),
  provider text NOT NULL,
  domain text NOT NULL,
  description text NOT NULL,
  notes text NOT NULL,
  recipient_email text,
  currency text NOT NULL CHECK (currency IN ('EUR','GBP','USD')),
  total_cents bigint NOT NULL CHECK (total_cents BETWEEN 1 AND 999999999999999),
  vat_cents bigint NOT NULL CHECK (vat_cents BETWEEN 0 AND total_cents),
  cost_cents bigint CHECK (cost_cents BETWEEN 0 AND 999999999999999),
  starts_on date NOT NULL,
  expires_on date,
  next_due_on date NOT NULL,
  billing_months int NOT NULL CHECK (billing_months BETWEEN 1 AND 36),
  billing_day int NOT NULL CHECK (billing_day BETWEEN 1 AND 31),
  reminder_days int[] NOT NULL CHECK (cardinality(reminder_days) BETWEEN 1 AND 10),
  pause_pending boolean NOT NULL DEFAULT false,
  state text NOT NULL DEFAULT 'active' CHECK (state IN ('active','paused','cancelled')),
  version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  creation_hash text NOT NULL,
  PRIMARY KEY (organization_id,id),
  FOREIGN KEY (organization_id,client_id) REFERENCES city_crm.clients(organization_id,id)
);
CREATE INDEX city_subscriptions_due ON city_crm.financial_subscriptions(organization_id,next_due_on) WHERE state='active';

CREATE TABLE city_crm.financial_billing_cycles (
  organization_id uuid NOT NULL,
  subscription_id uuid NOT NULL,
  agreement_id uuid NOT NULL,
  due_on date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  renewed_at timestamptz,
  renewed_by text,
  renewed_until date,
  CHECK ((renewed_at IS NULL AND renewed_by IS NULL AND renewed_until IS NULL) OR
     (renewed_at IS NOT NULL AND renewed_by IS NOT NULL AND renewed_until IS NOT NULL)),
  PRIMARY KEY (organization_id,subscription_id,due_on),
  UNIQUE (organization_id,agreement_id),
  FOREIGN KEY (organization_id,subscription_id) REFERENCES city_crm.financial_subscriptions(organization_id,id),
  FOREIGN KEY (organization_id,agreement_id) REFERENCES city_crm.financial_agreements(organization_id,id)
);

ALTER TABLE city_crm.financial_email_queue DROP CONSTRAINT financial_email_queue_organization_id_document_id_key;
ALTER TABLE city_crm.financial_email_queue ADD COLUMN schedule_key text NOT NULL DEFAULT 'initial',
  ADD COLUMN scheduled_on date;
ALTER TABLE city_crm.financial_email_queue ADD UNIQUE (organization_id,document_id,schedule_key);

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
  FOREACH relation IN ARRAY ARRAY['financial_subscriptions','financial_billing_cycles'] LOOP
    EXECUTE format('ALTER TABLE city_crm.%I ENABLE ROW LEVEL SECURITY',relation);
    EXECUTE format('ALTER TABLE city_crm.%I FORCE ROW LEVEL SECURITY',relation);
    EXECUTE format('CREATE POLICY financial_read ON city_crm.%I FOR SELECT USING (%s)',relation,format(access_check,relation));
    EXECUTE format('CREATE POLICY financial_insert ON city_crm.%I FOR INSERT WITH CHECK (%s)',relation,format(access_check,relation));
    EXECUTE format('CREATE POLICY financial_update ON city_crm.%I FOR UPDATE USING (%s) WITH CHECK (%s)',
      relation,format(access_check,relation) || CASE relation WHEN 'financial_billing_cycles' THEN ' AND renewed_at IS NULL' ELSE '' END,
      format(access_check,relation));
    EXECUTE format('GRANT SELECT, INSERT ON city_crm.%I TO city_crm_runtime',relation);
  END LOOP;
END $$;
GRANT UPDATE (state,version,next_due_on,expires_on,billing_day) ON city_crm.financial_subscriptions TO city_crm_runtime;
GRANT UPDATE (renewed_at,renewed_by,renewed_until) ON city_crm.financial_billing_cycles TO city_crm_runtime;
GRANT UPDATE (scheduled_on) ON city_crm.financial_email_queue TO city_crm_runtime;
COMMIT;

\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout='5s';

DO $$
BEGIN
  IF current_database() NOT IN ('iluma_city','iluma_city_test') THEN
    RAISE EXCEPTION 'STOP: not a CITY database';
  END IF;
END $$;

CREATE TABLE city_crm.financial_bank_accounts (
  organization_id uuid NOT NULL REFERENCES city_crm.organizations(id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  name text NOT NULL,
  beneficiary text NOT NULL,
  iban text NOT NULL CHECK (iban ~ '^[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}$'),
  bic text NOT NULL,
  currency text NOT NULL CHECK (currency IN ('EUR','GBP','USD')),
  instructions text NOT NULL,
  display_order integer NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT true,
  PRIMARY KEY (organization_id,id),
  UNIQUE (organization_id,iban,currency)
);

CREATE TABLE city_crm.financial_bank_submissions (
  organization_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL,
  bank_id uuid NOT NULL,
  bank_snapshot jsonb NOT NULL,
  sha256 text NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  pdf bytea CHECK (pdf IS NULL OR octet_length(pdf) BETWEEN 1 AND 4194304),
  declared_cents bigint CHECK (declared_cents BETWEEN 1 AND 999999999999999),
  deposited_on date,
  depositor text NOT NULL,
  notes text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','confirmed','rejected')),
  reviewed_at timestamptz,
  reviewed_by text,
  review_note text,
  payment_id uuid,
  CHECK ((state='confirmed')=(payment_id IS NOT NULL)),
  CHECK ((state='pending')=(reviewed_at IS NULL AND reviewed_by IS NULL)),
  PRIMARY KEY (organization_id,id),
  UNIQUE (organization_id,request_id,sha256),
  UNIQUE (organization_id,payment_id),
  FOREIGN KEY (organization_id,request_id) REFERENCES city_crm.financial_payment_requests(organization_id,id),
  FOREIGN KEY (organization_id,bank_id) REFERENCES city_crm.financial_bank_accounts(organization_id,id),
  FOREIGN KEY (organization_id,payment_id) REFERENCES city_crm.financial_payments(organization_id,id)
);
CREATE UNIQUE INDEX city_bank_one_pending ON city_crm.financial_bank_submissions (organization_id,request_id) WHERE state='pending';
CREATE INDEX city_bank_pending ON city_crm.financial_bank_submissions (organization_id,state,created_at DESC);

CREATE TABLE city_crm.financial_bank_file_views (
  organization_id uuid NOT NULL,
  submission_id uuid NOT NULL,
  actor text NOT NULL,
  accessed_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id,submission_id) REFERENCES city_crm.financial_bank_submissions (organization_id,id)
);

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
  FOREACH relation IN ARRAY ARRAY['financial_bank_accounts','financial_bank_submissions','financial_bank_file_views'] LOOP
    EXECUTE format('ALTER TABLE city_crm.%I ENABLE ROW LEVEL SECURITY',relation);
    EXECUTE format('ALTER TABLE city_crm.%I FORCE ROW LEVEL SECURITY',relation);
    EXECUTE format('CREATE POLICY financial_read ON city_crm.%I FOR SELECT USING (%s)',relation,format(access_check,relation));
    EXECUTE format('CREATE POLICY financial_insert ON city_crm.%I FOR INSERT WITH CHECK (%s)',relation,format(access_check,relation));
    EXECUTE format('GRANT SELECT, INSERT ON city_crm.%I TO city_crm_runtime',relation);
  END LOOP;
  EXECUTE format('CREATE POLICY financial_update ON city_crm.financial_bank_submissions FOR UPDATE USING (%s AND state=''pending'') WITH CHECK (%s AND state IN (''confirmed'',''rejected''))',
    format(access_check,'financial_bank_submissions'),format(access_check,'financial_bank_submissions'));
  EXECUTE format('CREATE POLICY financial_update ON city_crm.financial_bank_accounts FOR UPDATE USING (%s) WITH CHECK (%s)',
    format(access_check,'financial_bank_accounts'),format(access_check,'financial_bank_accounts'));
END $$;

GRANT UPDATE (state,reviewed_at,reviewed_by,review_note,payment_id) ON city_crm.financial_bank_submissions TO city_crm_runtime;
GRANT UPDATE (active) ON city_crm.financial_bank_accounts TO city_crm_runtime;
COMMIT;

\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout='5s';

DO $$
BEGIN
  IF current_database() NOT IN ('iluma_city','iluma_city_test') THEN
    RAISE EXCEPTION 'STOP: not a CITY database';
  END IF;
END $$;

CREATE SEQUENCE city_crm.financial_proforma_number AS bigint;
CREATE SEQUENCE city_crm.financial_receipt_number AS bigint;
GRANT USAGE ON SEQUENCE city_crm.financial_proforma_number,city_crm.financial_receipt_number TO city_crm_runtime;

CREATE TABLE city_crm.financial_document_settings (
  organization_id uuid PRIMARY KEY REFERENCES city_crm.organizations(id),
  version int NOT NULL DEFAULT 1,
  configuration jsonb NOT NULL CHECK (jsonb_typeof(configuration)='object')
);

CREATE TABLE city_crm.financial_documents (
  organization_id uuid NOT NULL,
  client_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('proforma','collection_receipt')),
  number text NOT NULL,
  request_id uuid,
  payment_id uuid,
  snapshot jsonb NOT NULL CHECK (jsonb_typeof(snapshot)='object'),
  pdf bytea,
  PRIMARY KEY (organization_id,id),
  UNIQUE (organization_id,kind,number),
  UNIQUE (organization_id,request_id),
  UNIQUE (organization_id,payment_id),
  CHECK ((kind='proforma' AND request_id IS NOT NULL AND payment_id IS NULL) OR
         (kind='collection_receipt' AND request_id IS NULL AND payment_id IS NOT NULL)),
  FOREIGN KEY (organization_id,client_id) REFERENCES city_crm.clients(organization_id,id),
  FOREIGN KEY (organization_id,request_id) REFERENCES city_crm.financial_payment_requests(organization_id,id),
  FOREIGN KEY (organization_id,payment_id) REFERENCES city_crm.financial_payments(organization_id,id)
);

CREATE TABLE city_crm.financial_public_links (
  organization_id uuid NOT NULL,
  request_id uuid NOT NULL,
  nonce uuid NOT NULL DEFAULT gen_random_uuid(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  PRIMARY KEY (organization_id,request_id),
  UNIQUE (organization_id,nonce),
  FOREIGN KEY (organization_id,request_id) REFERENCES city_crm.financial_payment_requests(organization_id,id)
);

CREATE TABLE city_crm.financial_email_queue (
  organization_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL,
  recipient text NOT NULL CHECK (char_length(recipient) BETWEEN 1 AND 254),
  created_at timestamptz NOT NULL DEFAULT now(),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  first_attempt_at timestamptz,
  attempts int NOT NULL DEFAULT 0,
  sent_at timestamptz,
  provider_id text,
  finished_as text CHECK (finished_as IN ('sent','failed','suppressed')),
  last_error text,
  claim_id uuid,
  lease_until timestamptz,
  envelope jsonb,
  PRIMARY KEY (organization_id,id),
  UNIQUE (organization_id,document_id),
  FOREIGN KEY (organization_id,document_id) REFERENCES city_crm.financial_documents(organization_id,id)
);
CREATE INDEX city_mail_queue_ready ON city_crm.financial_email_queue (organization_id,next_attempt_at)
  WHERE finished_as IS NULL;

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
    'financial_document_settings','financial_documents','financial_public_links','financial_email_queue'
  ] LOOP
    EXECUTE format('ALTER TABLE city_crm.%I ENABLE ROW LEVEL SECURITY',relation);
    EXECUTE format('ALTER TABLE city_crm.%I FORCE ROW LEVEL SECURITY',relation);
    EXECUTE format('CREATE POLICY financial_read ON city_crm.%I FOR SELECT USING (%s)',relation,format(access_check,relation));
    EXECUTE format('CREATE POLICY financial_insert ON city_crm.%I FOR INSERT WITH CHECK (%s)',relation,format(access_check,relation));
    EXECUTE format('CREATE POLICY financial_update ON city_crm.%I FOR UPDATE USING (%s) WITH CHECK (%s)',
      relation,format(access_check,relation) || CASE relation WHEN 'financial_documents' THEN ' AND pdf IS NULL' ELSE '' END,
      format(access_check,relation) || CASE relation WHEN 'financial_documents' THEN ' AND pdf IS NOT NULL' ELSE '' END);
    EXECUTE format('GRANT SELECT, INSERT ON city_crm.%I TO city_crm_runtime',relation);
  END LOOP;
END $$;

GRANT UPDATE (configuration,version) ON city_crm.financial_document_settings TO city_crm_runtime;
GRANT UPDATE (pdf) ON city_crm.financial_documents TO city_crm_runtime;
GRANT UPDATE (nonce,expires_at,revoked_at) ON city_crm.financial_public_links TO city_crm_runtime;
GRANT UPDATE (next_attempt_at,first_attempt_at,attempts,sent_at,provider_id,finished_as,last_error,
  claim_id,lease_until,envelope) ON city_crm.financial_email_queue TO city_crm_runtime;
COMMIT;

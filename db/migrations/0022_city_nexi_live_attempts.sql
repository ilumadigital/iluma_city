BEGIN;
SET LOCAL lock_timeout='5s';

CREATE TABLE city_crm.nexi_live_attempts (
  organization_id uuid NOT NULL,
  order_id text NOT NULL CHECK (order_id ~ '^CL[a-f0-9]{24}$'),
  request_id uuid NOT NULL,
  checkout_nonce text NOT NULL CHECK (checkout_nonce ~ '^[a-f0-9]{32}$'),
  ledger_key uuid NOT NULL DEFAULT gen_random_uuid(),
  amount_cents bigint NOT NULL CHECK (amount_cents BETWEEN 1 AND 999999999),
  checkout_url text,
  token_hash bytea CHECK (octet_length(token_hash)=32),
  closed_at timestamptz,
  operation_id text,
  next_check_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id,order_id),
  UNIQUE (organization_id,operation_id),
  CHECK (checkout_url IS NULL OR token_hash IS NOT NULL),
  CHECK (operation_id IS NULL OR closed_at IS NOT NULL),
  FOREIGN KEY (organization_id,request_id)
    REFERENCES city_crm.financial_payment_requests(organization_id,id)
);

CREATE UNIQUE INDEX nexi_live_open_request ON city_crm.nexi_live_attempts (organization_id,request_id)
  WHERE closed_at IS NULL;
CREATE INDEX nexi_live_pending_checks ON city_crm.nexi_live_attempts (organization_id,next_check_at)
  WHERE closed_at IS NULL;

ALTER TABLE city_crm.nexi_live_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE city_crm.nexi_live_attempts FORCE ROW LEVEL SECURITY;
CREATE POLICY nexi_live_finance ON city_crm.nexi_live_attempts
  USING (
    organization_id::text=current_setting('app.city_org_id',true) AND EXISTS (
      SELECT 1 FROM city_crm.members m
      WHERE m.organization_id=nexi_live_attempts.organization_id
        AND m.auth_user_id=current_setting('app.city_user_id',true)
        AND m.role IN ('owner','admin','finance')
    )
  );
GRANT SELECT, INSERT ON city_crm.nexi_live_attempts TO city_crm_runtime;
GRANT UPDATE (checkout_url, token_hash, closed_at, operation_id, next_check_at)
  ON city_crm.nexi_live_attempts TO city_crm_runtime;
COMMIT;

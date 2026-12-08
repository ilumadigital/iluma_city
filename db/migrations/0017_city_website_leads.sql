\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout='5s';

DO $$
BEGIN
  IF current_database() NOT IN ('iluma_city','iluma_city_test') THEN
    RAISE EXCEPTION 'STOP: not a CITY database';
  END IF;
END $$;

CREATE TABLE city_crm.website_lead_submissions (
  organization_id uuid NOT NULL,
  submission_id text NOT NULL CHECK (char_length(submission_id) BETWEEN 8 AND 128),
  lead_id uuid NOT NULL,
  payload_hash text NOT NULL CHECK (payload_hash ~ '^[0-9a-f]{64}$'),
  details jsonb NOT NULL CHECK (jsonb_typeof(details)='object'),
  actor_user_id text NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id,submission_id),
  UNIQUE (organization_id,lead_id),
  FOREIGN KEY (organization_id,lead_id) REFERENCES city_crm.leads(organization_id,id)
);
CREATE INDEX city_website_lead_received ON city_crm.website_lead_submissions (organization_id,received_at DESC);

ALTER TABLE city_crm.website_lead_submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE city_crm.website_lead_submissions FORCE ROW LEVEL SECURITY;
CREATE POLICY city_website_lead_read ON city_crm.website_lead_submissions FOR SELECT USING (
  organization_id=NULLIF(current_setting('app.city_org_id',true),'')::uuid
  AND EXISTS (SELECT 1 FROM city_crm.members m
    WHERE m.organization_id=website_lead_submissions.organization_id AND m.auth_user_id=current_setting('app.city_user_id',true)
      AND m.role IN ('owner','admin','sales','operations'))
);
CREATE POLICY city_website_lead_insert ON city_crm.website_lead_submissions FOR INSERT WITH CHECK (
  organization_id=NULLIF(current_setting('app.city_org_id',true),'')::uuid
  AND actor_user_id=current_setting('app.city_user_id',true)
  AND EXISTS (SELECT 1 FROM city_crm.members m
    WHERE m.organization_id=website_lead_submissions.organization_id AND m.auth_user_id=current_setting('app.city_user_id',true)
      AND m.role IN ('owner','admin','sales'))
);
GRANT SELECT, INSERT ON city_crm.website_lead_submissions TO city_crm_runtime;
COMMIT;

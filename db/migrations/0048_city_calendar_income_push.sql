BEGIN;
SET LOCAL lock_timeout='5s';

ALTER TABLE city_crm.push_templates DROP CONSTRAINT push_templates_template_key_check;
ALTER TABLE city_crm.push_templates ADD CONSTRAINT push_templates_template_key_check CHECK(template_key IN (
 'lead','followup','callback','orange','red','converted','offer','deposit',
 'bank','nexi','cash','other','receipt','invoice','test','agenda','event','income'));

-- One publication per organization and MARK, even after a credential rotation.
-- Only the opaque event ID goes into each device's delivery history.
CREATE TABLE city_crm.income_push_events (
  organization_id uuid NOT NULL,
  mark text NOT NULL,
  credentials_at timestamptz NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id,mark),
  UNIQUE (organization_id,id),
  FOREIGN KEY (organization_id,credentials_at,mark)
    REFERENCES city_crm.mydata_records(organization_id,credentials_at,mark) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX income_push_recent ON city_crm.income_push_events(organization_id,created_at);
ALTER TABLE city_crm.income_push_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE city_crm.income_push_events FORCE ROW LEVEL SECURITY;
CREATE POLICY income_admin ON city_crm.income_push_events USING (
  organization_id::text=current_setting('app.city_org_id',true) AND EXISTS (
    SELECT 1 FROM city_crm.members m WHERE m.organization_id=income_push_events.organization_id
      AND m.auth_user_id=current_setting('app.city_user_id',true) AND m.role IN ('owner','admin')
  )
);
GRANT SELECT, INSERT(organization_id,mark,credentials_at) ON city_crm.income_push_events TO city_crm_runtime;
COMMIT;

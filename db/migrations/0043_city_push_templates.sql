BEGIN;
SET LOCAL lock_timeout='5s';

CREATE TABLE city_crm.push_templates (
  organization_id uuid NOT NULL REFERENCES city_crm.organizations(id),
  template_key text NOT NULL CHECK(template_key IN (
    'lead','followup','orange','red','converted','offer','deposit',
    'bank','nexi','cash','other','receipt','invoice','test')),
  title text NOT NULL CHECK(char_length(title) BETWEEN 1 AND 140 AND title ~ '[^[:space:]]'),
  body text NOT NULL CHECK(char_length(body) BETWEEN 1 AND 280 AND body ~ '[^[:space:]]'),
  enabled boolean NOT NULL CHECK(enabled OR template_key <> 'test'),
  version integer NOT NULL DEFAULT 1 CHECK(version > 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text NOT NULL DEFAULT current_setting('app.city_user_id'),
  PRIMARY KEY (organization_id,template_key)
);
ALTER TABLE city_crm.push_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE city_crm.push_templates FORCE ROW LEVEL SECURITY;
CREATE POLICY push_template_admin ON city_crm.push_templates USING (
  organization_id::text=current_setting('app.city_org_id',true) AND EXISTS (
    SELECT 1 FROM city_crm.members m WHERE m.organization_id=push_templates.organization_id
      AND m.auth_user_id=current_setting('app.city_user_id',true) AND m.role IN ('owner','admin')
  )
);
CREATE POLICY push_template_reader ON city_crm.push_templates FOR SELECT USING (
  organization_id::text=current_setting('app.city_org_id',true) AND EXISTS (
    SELECT 1 FROM city_crm.members m WHERE m.organization_id=push_templates.organization_id
      AND m.auth_user_id=current_setting('app.city_user_id',true)
      AND (template_key='test' OR (current_setting('app.city_push_worker',true)='on'
        AND m.role IN ('owner','admin','finance')))
  )
);
GRANT SELECT, INSERT(organization_id,template_key,title,body,enabled),
  UPDATE(title,body,enabled,version,updated_at,updated_by)
  ON city_crm.push_templates TO city_crm_runtime;
CREATE TRIGGER city_live AFTER INSERT OR UPDATE ON city_crm.push_templates
  FOR EACH ROW EXECUTE FUNCTION city_crm.live_change('settings');
COMMIT;

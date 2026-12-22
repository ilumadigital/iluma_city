BEGIN;
SET LOCAL lock_timeout='5s';

-- Parsed records only. One independent archive per tenant and credential revision.
CREATE TABLE city_crm.mydata_archive (
 organization_id uuid NOT NULL REFERENCES city_crm.organizations(id),
 credentials_at timestamptz NOT NULL,
 captured_at timestamptz,
 next_attempt timestamptz NOT NULL DEFAULT now(),
 lease uuid, lease_until timestamptz,
 sent_mark numeric(20,0) NOT NULL DEFAULT 0, received_mark numeric(20,0) NOT NULL DEFAULT 0,
 pending jsonb NOT NULL DEFAULT '{"transmitted":[],"received":[]}',
 issue text, issue_source text, failures integer NOT NULL DEFAULT 0,
 PRIMARY KEY (organization_id,credentials_at)
);
CREATE TABLE city_crm.mydata_records (
 organization_id uuid NOT NULL, credentials_at timestamptz NOT NULL,
 mark text NOT NULL CHECK(mark ~ '^[0-9]{1,20}$'),
 issued text, document jsonb, cancellation text,
 PRIMARY KEY (organization_id,credentials_at,mark),
 FOREIGN KEY (organization_id,credentials_at) REFERENCES city_crm.mydata_archive,
 CHECK(document IS NOT NULL OR cancellation IS NOT NULL)
);
CREATE INDEX mydata_archive_dates ON city_crm.mydata_records(organization_id,credentials_at,issued);
CREATE INDEX mydata_archive_clients ON city_crm.mydata_records(organization_id,credentials_at,(document->>'counterpart_vat'));
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['mydata_archive','mydata_records'] LOOP
  EXECUTE format('ALTER TABLE city_crm.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE city_crm.%I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format($policy$CREATE POLICY archive_admin ON city_crm.%I USING(
    organization_id::text=current_setting('app.city_org_id',true) AND EXISTS(
    SELECT 1 FROM city_crm.members m WHERE m.organization_id=%I.organization_id
    AND m.auth_user_id=current_setting('app.city_user_id',true) AND m.role IN ('owner','admin')))$policy$,t,t);
  EXECUTE format('GRANT SELECT,INSERT,UPDATE ON city_crm.%I TO city_crm_runtime',t);
 END LOOP;
END $$;
CREATE TRIGGER city_live AFTER UPDATE OF captured_at,issue ON city_crm.mydata_archive
 FOR EACH ROW EXECUTE FUNCTION city_crm.live_change('mydata');
UPDATE city_crm.mydata_schedule SET next_run=least(next_run,now()+interval '30 minutes')
 WHERE enabled AND outcome='complete';
COMMIT;

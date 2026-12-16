BEGIN;
SET LOCAL lock_timeout='5s';
CREATE TABLE city_crm.mydata_schedule (
 organization_id uuid PRIMARY KEY REFERENCES city_crm.organizations(id),
 enabled boolean NOT NULL,authorized_by text NOT NULL,
 next_run timestamptz NOT NULL DEFAULT now(),attempt_at timestamptz,lease uuid,
 lease_until timestamptz, outcome text CHECK(outcome IN ('complete','failed','partial','configuration')),
 version integer NOT NULL DEFAULT 1
);
CREATE TABLE city_crm.mydata_snapshot (
 organization_id uuid PRIMARY KEY REFERENCES city_crm.organizations(id),
 captured_at timestamptz NOT NULL DEFAULT now(),starts_on date NOT NULL,ends_on date NOT NULL,
 credentials_at timestamptz NOT NULL, documents jsonb NOT NULL CHECK(jsonb_typeof(documents)='array')
);
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['mydata_schedule','mydata_snapshot'] LOOP
  EXECUTE format('ALTER TABLE city_crm.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE city_crm.%I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format($policy$CREATE POLICY sync_admin ON city_crm.%I USING(
    organization_id::text=current_setting('app.city_org_id',true) AND EXISTS(
    SELECT 1 FROM city_crm.members m WHERE m.organization_id=%I.organization_id
    AND m.auth_user_id=current_setting('app.city_user_id',true) AND m.role IN ('owner','admin')))$policy$,t,t);
  EXECUTE format('GRANT SELECT,INSERT,UPDATE ON city_crm.%I TO city_crm_runtime',t);
 END LOOP;
END $$;
CREATE POLICY worker_schedule ON city_crm.mydata_schedule FOR SELECT USING(
 organization_id::text=current_setting('app.city_org_id',true) AND EXISTS(
 SELECT 1 FROM city_crm.members m WHERE m.organization_id=mydata_schedule.organization_id
 AND m.auth_user_id=current_setting('app.city_user_id',true) AND m.role='finance'));
CREATE POLICY sync_authorizer ON city_crm.mydata_schedule AS RESTRICTIVE FOR INSERT WITH CHECK(
 authorized_by=current_setting('app.city_user_id',true));
CREATE POLICY sync_reauthorize ON city_crm.mydata_schedule AS RESTRICTIVE FOR UPDATE
 USING(true) WITH CHECK(authorized_by=current_setting('app.city_user_id',true));
COMMIT;

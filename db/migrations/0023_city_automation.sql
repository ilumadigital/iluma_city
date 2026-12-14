BEGIN;
SET LOCAL lock_timeout='5s';
CREATE TABLE city_crm.automation_events (
 organization_id uuid NOT NULL REFERENCES city_crm.organizations(id),
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 actor text NOT NULL DEFAULT current_setting('app.city_user_id'),
 job_id uuid,
 event text NOT NULL CHECK(event IN ('pause','resume','retry','start','sent','failed','waiting','suppressed')),
 attempt integer,
 at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(organization_id,job_id) REFERENCES city_crm.financial_email_queue(organization_id,id)
);
CREATE INDEX automation_control ON city_crm.automation_events(organization_id,id DESC) WHERE job_id IS NULL;
CREATE INDEX automation_history ON city_crm.automation_events(organization_id,job_id,id DESC);
CREATE TABLE city_crm.worker_ticks (
 organization_id uuid PRIMARY KEY REFERENCES city_crm.organizations(id),
 last_tick timestamptz NOT NULL DEFAULT clock_timestamp()
);
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['automation_events','worker_ticks'] LOOP
  EXECUTE format('ALTER TABLE city_crm.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE city_crm.%I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format($policy$CREATE POLICY finance ON city_crm.%I USING (
   organization_id::text=current_setting('app.city_org_id',true) AND EXISTS (
    SELECT 1 FROM city_crm.members m WHERE m.organization_id=%I.organization_id
     AND m.auth_user_id=current_setting('app.city_user_id',true) AND m.role IN ('owner','admin','finance')
   ))$policy$,t,t);
 END LOOP;
END $$;
CREATE POLICY control_admin ON city_crm.automation_events AS RESTRICTIVE FOR INSERT WITH CHECK (
 actor=current_setting('app.city_user_id') AND
 (event NOT IN ('pause','resume','retry') OR EXISTS (
 SELECT 1 FROM city_crm.members m WHERE m.organization_id=automation_events.organization_id
 AND m.auth_user_id=actor AND m.role IN ('owner','admin')))
 AND (job_id IS NULL)=(event IN ('pause','resume'))
);
GRANT SELECT,INSERT ON city_crm.worker_ticks TO city_crm_runtime;
GRANT UPDATE(last_tick) ON city_crm.worker_ticks TO city_crm_runtime;
GRANT SELECT ON city_crm.automation_events TO city_crm_runtime;
GRANT INSERT(organization_id,job_id,event,attempt) ON city_crm.automation_events TO city_crm_runtime;
COMMIT;

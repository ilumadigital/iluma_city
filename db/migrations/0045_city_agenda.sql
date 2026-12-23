BEGIN;
SET LOCAL lock_timeout='5s';

-- Only explicit Google opt-ins produce a remote deletion job. Keep the audit
-- even when the network is down or the event is already gone.
CREATE TABLE city_crm.calendar_removals (
 organization_id uuid NOT NULL REFERENCES city_crm.organizations(id),
 kind text NOT NULL CHECK(kind IN ('calendar','contact')),
 target uuid NOT NULL,
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 500),
 actor text NOT NULL DEFAULT current_setting('app.city_user_id'),
 removed_at timestamptz NOT NULL DEFAULT now(),
 google_id text CHECK(google_id ~ '^[0-9a-f]{64}$'),
 confirmed_at timestamptz,
 PRIMARY KEY(organization_id,kind,target)
);
CREATE INDEX pending_calendar_removals ON city_crm.calendar_removals(organization_id)
 WHERE google_id IS NOT NULL AND confirmed_at IS NULL;

-- A short lease serializes Google inserts across tabs/servers without holding
-- an open database transaction during OAuth or network requests.
CREATE TABLE city_crm.calendar_bookings (
 organization_id uuid NOT NULL,
 lead_id uuid NOT NULL,
 lease uuid NOT NULL,
 expires timestamptz NOT NULL,
 PRIMARY KEY(organization_id,lead_id),
 FOREIGN KEY(organization_id,lead_id) REFERENCES city_crm.leads(organization_id,id)
);
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['calendar_removals','calendar_bookings'] LOOP
  EXECUTE format('ALTER TABLE city_crm.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE city_crm.%I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format($policy$CREATE POLICY agenda_sales ON city_crm.%I USING (
   organization_id::text=current_setting('app.city_org_id',true) AND EXISTS (
    SELECT 1 FROM city_crm.members m WHERE m.organization_id=%I.organization_id
     AND m.auth_user_id=current_setting('app.city_user_id',true) AND m.role IN ('owner','admin','sales')
   ))$policy$,t,t);
 END LOOP;
END $$;
GRANT SELECT, INSERT(organization_id,kind,target,reason,google_id), UPDATE(confirmed_at)
 ON city_crm.calendar_removals TO city_crm_runtime;
GRANT SELECT,INSERT,UPDATE(lease,expires) ON city_crm.calendar_bookings TO city_crm_runtime;

-- A removed calendar item cannot be restored by editing the archive.
CREATE POLICY agenda_visibility ON city_crm.calendar_removals FOR SELECT USING(
 organization_id::text=current_setting('app.city_org_id',true) AND EXISTS (
 SELECT 1 FROM city_crm.members m WHERE m.organization_id=calendar_removals.organization_id
 AND m.auth_user_id=current_setting('app.city_user_id',true)));
CREATE POLICY visible_meeting ON city_crm.work_items AS RESTRICTIVE FOR SELECT USING(
 kind<>'calendar' OR NOT EXISTS (SELECT 1 FROM city_crm.calendar_removals d
 WHERE d.organization_id=work_items.organization_id AND d.kind='calendar' AND d.target=work_items.id));
COMMIT;

BEGIN;
SET LOCAL lock_timeout='5s';

-- A fresh response window must never replace the original acquisition date.
ALTER TABLE city_crm.leads ADD COLUMN timer_started_at timestamptz;
GRANT UPDATE(timer_started_at) ON city_crm.leads TO city_crm_runtime;

-- One durable record per scheduling request, including the state of Calendar delivery.
CREATE TABLE city_crm.lead_followups (
 organization_id uuid NOT NULL,
 id uuid NOT NULL,
 lead_id uuid NOT NULL,
 scheduled_by text NOT NULL DEFAULT current_setting('app.city_user_id'),
 contact_on date NOT NULL,
 service text NOT NULL CHECK(length(btrim(service)) BETWEEN 1 AND 120),
 company_name text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 wake_at timestamptz NOT NULL,
 activated_at timestamptz,
 cancelled_at timestamptz,
 google_url text,
 sync_after timestamptz DEFAULT now(),
 lease uuid,
 attempts integer NOT NULL DEFAULT 0,
 PRIMARY KEY(organization_id,id),
 FOREIGN KEY(organization_id,lead_id) REFERENCES city_crm.leads(organization_id,id)
);
CREATE UNIQUE INDEX one_pending_contact ON city_crm.lead_followups(organization_id,lead_id)
 WHERE activated_at IS NULL AND cancelled_at IS NULL;
CREATE INDEX lead_contacts ON city_crm.lead_followups(organization_id,lead_id,created_at DESC);
CREATE INDEX contacts_due ON city_crm.lead_followups(organization_id,wake_at)
 WHERE activated_at IS NULL AND cancelled_at IS NULL;
CREATE INDEX contacts_sync ON city_crm.lead_followups(organization_id,sync_after) WHERE sync_after IS NOT NULL;

ALTER TABLE city_crm.lead_followups ENABLE ROW LEVEL SECURITY;
ALTER TABLE city_crm.lead_followups FORCE ROW LEVEL SECURITY;
CREATE POLICY contact_reader ON city_crm.lead_followups FOR SELECT USING(
 organization_id::text=current_setting('app.city_org_id',true) AND EXISTS(
 SELECT 1 FROM city_crm.members m WHERE m.organization_id=lead_followups.organization_id
 AND m.auth_user_id=current_setting('app.city_user_id',true)));
CREATE POLICY contact_writer ON city_crm.lead_followups FOR INSERT WITH CHECK(
 organization_id::text=current_setting('app.city_org_id',true) AND scheduled_by=current_setting('app.city_user_id',true)
 AND EXISTS(SELECT 1 FROM city_crm.members m WHERE m.organization_id=lead_followups.organization_id
 AND m.auth_user_id=scheduled_by AND m.role IN ('owner','admin','sales')));
CREATE POLICY contact_update ON city_crm.lead_followups FOR UPDATE USING(
 organization_id::text=current_setting('app.city_org_id',true) AND EXISTS(
 SELECT 1 FROM city_crm.members m WHERE m.organization_id=lead_followups.organization_id
 AND m.auth_user_id=current_setting('app.city_user_id',true) AND m.role IN ('owner','admin','sales')));
GRANT SELECT, INSERT, UPDATE(activated_at,cancelled_at,google_url,sync_after,lease,attempts)
 ON city_crm.lead_followups TO city_crm_runtime;
CREATE TRIGGER city_live AFTER INSERT OR UPDATE OF activated_at,cancelled_at,google_url
 ON city_crm.lead_followups FOR EACH ROW EXECUTE FUNCTION city_crm.live_change('leads');

-- All write paths (including conversion, deletion and legacy actions) must cancel stale jobs.
-- Activation marks the contact first, preserving its Calendar event on the return to NEW.
CREATE FUNCTION city_crm.cancel_lead_contact() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 UPDATE city_crm.lead_followups SET cancelled_at=now(),
   sync_after=CASE WHEN attempts>0 THEN greatest(now(),sync_after) END
 WHERE organization_id=NEW.organization_id AND lead_id=NEW.id AND cancelled_at IS NULL
 AND (activated_at IS NULL OR (contact_on >= (now() AT TIME ZONE 'Europe/Athens')::date
   AND (NEW.deleted_at IS NOT NULL OR NEW.client_id IS NOT NULL OR NEW.status IN ('lost','qualified','booked'))));
 RETURN NULL;
END $$;
CREATE TRIGGER cancel_contact AFTER UPDATE OF status,client_id,deleted_at ON city_crm.leads
 FOR EACH ROW EXECUTE FUNCTION city_crm.cancel_lead_contact();

COMMIT;

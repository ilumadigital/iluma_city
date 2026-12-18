BEGIN;
SET LOCAL lock_timeout='5s';
ALTER TABLE city_crm.financial_agreements ADD COLUMN contract_url text;
GRANT UPDATE(contract_url) ON city_crm.financial_agreements TO city_crm_runtime;
ALTER TABLE city_crm.proposals ADD COLUMN content jsonb, ADD COLUMN acceptance jsonb;
GRANT UPDATE(acceptance) ON city_crm.proposals TO city_crm_runtime;
CREATE TABLE city_crm.office_settings(
 organization_id uuid PRIMARY KEY REFERENCES city_crm.organizations(id),
 template jsonb, sms_secret text, sender text, pid text, enabled boolean NOT NULL DEFAULT false
);
CREATE TABLE city_crm.office_events(
 organization_id uuid NOT NULL REFERENCES city_crm.organizations(id),
 kind text NOT NULL CHECK(kind IN ('sms-offer','sms-payment','invoice','accepted','settlement','archive')),
 target uuid NOT NULL, seq bigint GENERATED ALWAYS AS IDENTITY (START WITH 2000000000000),
 state text NOT NULL, detail text, charge numeric, created_at timestamptz NOT NULL DEFAULT now(),
 actor text NOT NULL DEFAULT current_setting('app.city_user_id'), PRIMARY KEY(organization_id,kind,target), UNIQUE(seq)
);
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['office_settings','office_events'] LOOP
 EXECUTE format('ALTER TABLE city_crm.%I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('ALTER TABLE city_crm.%I FORCE ROW LEVEL SECURITY',t);
 EXECUTE format('CREATE POLICY office_scope ON city_crm.%I USING (
 organization_id::text=current_setting(''app.city_org_id'',true) AND EXISTS(
 SELECT 1 FROM city_crm.members m WHERE m.organization_id=%I.organization_id
 AND m.auth_user_id=current_setting(''app.city_user_id'',true) AND m.role IN (%s)))',t,t,
 CASE WHEN t='office_settings' THEN '''owner'',''admin''' ELSE '''owner'',''admin'',''finance''' END);
 EXECUTE format('GRANT SELECT,INSERT,UPDATE ON city_crm.%I TO city_crm_runtime',t);
 END LOOP;
END $$;
COMMIT;

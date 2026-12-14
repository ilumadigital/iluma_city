BEGIN;
SET LOCAL lock_timeout='5s';
CREATE TABLE city_crm.proposals (
 organization_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(),
 series uuid NOT NULL, revision integer NOT NULL CHECK(revision>0),
 client_id uuid NOT NULL, title text NOT NULL, description text NOT NULL,
 items jsonb NOT NULL CHECK(jsonb_typeof(items)='array'),
 amount_cents bigint NOT NULL CHECK(amount_cents>0 AND amount_cents<=999999999999999),
 vat_cents bigint NOT NULL CHECK(vat_cents>=0 AND vat_cents<=amount_cents),
 expires_on date NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 author text NOT NULL DEFAULT current_setting('app.city_user_id'),
 state text NOT NULL DEFAULT 'open' CHECK(state IN ('open','withdrawn','accepted','rejected')),
 delivery_started timestamptz, delivery_result text, delivery_actor text,
 resolved_at timestamptz, agreement_id uuid, responded_by text,
 PRIMARY KEY(organization_id,id), UNIQUE(organization_id,series,revision),
 FOREIGN KEY(organization_id,client_id) REFERENCES city_crm.clients(organization_id,id),
 FOREIGN KEY(organization_id,agreement_id) REFERENCES city_crm.financial_agreements(organization_id,id),
 CHECK((state='accepted')=(agreement_id IS NOT NULL)),
 CHECK((state='open')=(resolved_at IS NULL))
);
CREATE UNIQUE INDEX one_active_proposal ON city_crm.proposals(organization_id,series) WHERE state IN ('open','accepted');
ALTER TABLE city_crm.proposals ENABLE ROW LEVEL SECURITY;
ALTER TABLE city_crm.proposals FORCE ROW LEVEL SECURITY;
CREATE POLICY proposals_finance ON city_crm.proposals USING (
 organization_id::text=current_setting('app.city_org_id',true) AND EXISTS(
 SELECT 1 FROM city_crm.members m WHERE m.organization_id=proposals.organization_id
 AND m.auth_user_id=current_setting('app.city_user_id',true) AND m.role IN ('owner','admin','finance')));
CREATE POLICY proposals_once ON city_crm.proposals AS RESTRICTIVE FOR UPDATE
 USING(state='open') WITH CHECK(state<>'open' OR delivery_started IS NOT NULL);
GRANT SELECT, INSERT ON city_crm.proposals TO city_crm_runtime;
GRANT UPDATE(delivery_started,delivery_result,delivery_actor,state,resolved_at,agreement_id,responded_by) ON city_crm.proposals TO city_crm_runtime;
COMMIT;

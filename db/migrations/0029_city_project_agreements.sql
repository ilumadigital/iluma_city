BEGIN;
SET LOCAL lock_timeout='5s';
-- Preserve the client identity even when a non-finance collaborator edits a card.
ALTER TABLE city_crm.work_items ADD CONSTRAINT project_client_key UNIQUE(organization_id,id,client_id);
CREATE TABLE city_crm.project_agreements (
 organization_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(),
 card_id uuid NOT NULL, agreement_id uuid NOT NULL, client_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('base','extra')), deposit boolean NOT NULL,
 linked_by text NOT NULL DEFAULT current_setting('app.city_user_id'),linked_at timestamptz NOT NULL DEFAULT now(),
 released_by text,released_at timestamptz,
 bound_client uuid GENERATED ALWAYS AS (CASE WHEN released_at IS NULL THEN client_id END) STORED,
 PRIMARY KEY(organization_id,id),
 CONSTRAINT project_bound_client FOREIGN KEY(organization_id,card_id, bound_client) REFERENCES city_crm.work_items(organization_id,id,client_id),
 FOREIGN KEY(organization_id,agreement_id) REFERENCES city_crm.financial_agreements(organization_id,id),
 CHECK((released_at IS NULL)=(released_by IS NULL))
);
CREATE UNIQUE INDEX project_agreement_once ON city_crm.project_agreements(organization_id,agreement_id) WHERE released_at IS NULL;
CREATE UNIQUE INDEX project_base_once ON city_crm.project_agreements(organization_id,card_id) WHERE released_at IS NULL AND kind='base';
CREATE INDEX project_active ON city_crm.project_agreements(organization_id,card_id) WHERE released_at IS NULL;
ALTER TABLE city_crm.project_agreements ENABLE ROW LEVEL SECURITY;
ALTER TABLE city_crm.project_agreements FORCE ROW LEVEL SECURITY;
CREATE POLICY project_finance ON city_crm.project_agreements USING (
 organization_id::text=current_setting('app.city_org_id',true) AND EXISTS(
 SELECT 1 FROM city_crm.members m WHERE m.organization_id=project_agreements.organization_id
 AND m.auth_user_id=current_setting('app.city_user_id',true) AND m.role IN ('owner','admin','finance')));
CREATE POLICY project_link ON city_crm.project_agreements AS RESTRICTIVE FOR INSERT WITH CHECK(
 released_at IS NULL AND linked_by=current_setting('app.city_user_id',true)
 AND EXISTS (SELECT 1 FROM city_crm.financial_agreements a WHERE a.organization_id=project_agreements.organization_id
   AND a.id=project_agreements.agreement_id AND a.client_id=project_agreements.client_id)
 AND EXISTS (SELECT 1 FROM city_crm.work_items w WHERE w.organization_id=project_agreements.organization_id
   AND w.id=project_agreements.card_id AND w.kind='board' AND NOT w.archived));
CREATE POLICY project_release ON city_crm.project_agreements AS RESTRICTIVE FOR UPDATE
 USING(released_at IS NULL) WITH CHECK(released_at IS NOT NULL AND released_by=current_setting('app.city_user_id',true));
GRANT SELECT, INSERT(organization_id,card_id,client_id,agreement_id,kind,deposit) ON city_crm.project_agreements TO city_crm_runtime;
GRANT UPDATE(released_at,released_by) ON city_crm.project_agreements TO city_crm_runtime;
COMMIT;

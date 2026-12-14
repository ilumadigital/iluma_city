BEGIN;
SET LOCAL lock_timeout='5s';
CREATE TABLE city_crm.financial_costs (
 organization_id uuid NOT NULL REFERENCES city_crm.organizations(id),
 id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('expense','target')),
 title text NOT NULL CHECK(char_length(title) BETWEEN 1 AND 160),
 booked_on date NOT NULL,
 currency text NOT NULL CHECK(currency IN ('EUR','GBP','USD')),
 amount_cents bigint NOT NULL CHECK(amount_cents BETWEEN 1 AND 999999999999999),
 author text NOT NULL DEFAULT current_setting('app.city_user_id'),
 created_at timestamptz NOT NULL DEFAULT now(),
 voided_at timestamptz,voided_by text,
 CHECK ((voided_at IS NULL)=(voided_by IS NULL)),
 PRIMARY KEY (organization_id,id)
);
CREATE UNIQUE INDEX city_target_per_year ON city_crm.financial_costs(organization_id,currency,booked_on)
 WHERE kind='target' AND voided_at IS NULL;
ALTER TABLE city_crm.financial_costs ENABLE ROW LEVEL SECURITY;
ALTER TABLE city_crm.financial_costs FORCE ROW LEVEL SECURITY;
CREATE POLICY cost_access ON city_crm.financial_costs USING (
 organization_id::text=current_setting('app.city_org_id',true) AND EXISTS (
 SELECT 1 FROM city_crm.members m WHERE m.organization_id=financial_costs.organization_id
 AND m.auth_user_id=current_setting('app.city_user_id',true) AND m.role IN ('owner','admin','finance')));
CREATE POLICY void_once ON city_crm.financial_costs AS RESTRICTIVE FOR UPDATE
 USING (voided_at IS NULL) WITH CHECK(voided_at IS NOT NULL AND voided_by=current_setting('app.city_user_id'));
GRANT SELECT ON city_crm.financial_costs TO city_crm_runtime;
GRANT INSERT(organization_id,id,kind,title,booked_on,currency,amount_cents),UPDATE(voided_at,voided_by)
 ON city_crm.financial_costs TO city_crm_runtime;
COMMIT;

BEGIN;
SET LOCAL lock_timeout='5s';
CREATE TABLE city_crm.collection_holds (
 organization_id uuid NOT NULL,request_id uuid NOT NULL,id uuid NOT NULL DEFAULT gen_random_uuid(),
 reason text NOT NULL CHECK(char_length(reason) BETWEEN 1 AND 500),
 balance bigint NOT NULL CHECK(balance>0),
 actor text NOT NULL DEFAULT current_setting('app.city_user_id'),created_at timestamptz NOT NULL DEFAULT now(),
 restored_at timestamptz,restored_by text,
 PRIMARY KEY (organization_id,id),
 FOREIGN KEY (organization_id,request_id) REFERENCES city_crm.financial_payment_requests(organization_id,id)
);
CREATE UNIQUE INDEX one_hold ON city_crm.collection_holds(organization_id,request_id) WHERE restored_at IS NULL;
ALTER TABLE city_crm.collection_holds ENABLE ROW LEVEL SECURITY;
ALTER TABLE city_crm.collection_holds FORCE ROW LEVEL SECURITY;
CREATE POLICY finance ON city_crm.collection_holds USING (
 organization_id::text=current_setting('app.city_org_id',true) AND EXISTS(
 SELECT 1 FROM city_crm.members m WHERE m.organization_id=collection_holds.organization_id
 AND m.auth_user_id=current_setting('app.city_user_id',true) AND m.role IN ('owner','admin','finance')));
CREATE POLICY restore_once ON city_crm.collection_holds AS RESTRICTIVE FOR UPDATE
 USING(restored_at IS NULL) WITH CHECK(restored_at IS NOT NULL AND restored_by=current_setting('app.city_user_id'));
GRANT SELECT ON city_crm.collection_holds TO city_crm_runtime;
GRANT INSERT(organization_id,request_id,reason,balance),UPDATE(restored_at,restored_by)
 ON city_crm.collection_holds TO city_crm_runtime;
COMMIT;

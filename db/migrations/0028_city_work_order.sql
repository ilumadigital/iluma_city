BEGIN;
SET LOCAL lock_timeout='5s';
ALTER TABLE city_crm.work_items ADD COLUMN lane_position integer CHECK(lane_position>0);
GRANT UPDATE(lane_position) ON city_crm.work_items TO city_crm_runtime;

CREATE TABLE city_crm.meeting_cards(
 organization_id uuid NOT NULL, meeting_id uuid NOT NULL,card_id uuid NOT NULL,
 created_by text NOT NULL DEFAULT current_setting('app.city_user_id'),created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,meeting_id),UNIQUE(organization_id,card_id),
 FOREIGN KEY(organization_id,meeting_id) REFERENCES city_crm.work_items(organization_id,id),
 FOREIGN KEY(organization_id,card_id) REFERENCES city_crm.work_items(organization_id,id)
);
ALTER TABLE city_crm.meeting_cards ENABLE ROW LEVEL SECURITY;
ALTER TABLE city_crm.meeting_cards FORCE ROW LEVEL SECURITY;
CREATE POLICY meeting_read ON city_crm.meeting_cards FOR SELECT USING(
 organization_id::text=current_setting('app.city_org_id',true) AND EXISTS(
 SELECT 1 FROM city_crm.members m WHERE m.organization_id=meeting_cards.organization_id
 AND m.auth_user_id=current_setting('app.city_user_id',true)));
CREATE POLICY meeting_create ON city_crm.meeting_cards FOR INSERT WITH CHECK(
 organization_id::text=current_setting('app.city_org_id',true) AND EXISTS(
 SELECT 1 FROM city_crm.members m WHERE m.organization_id=meeting_cards.organization_id
 AND m.auth_user_id=current_setting('app.city_user_id',true) AND m.role IN ('owner','admin','sales','operations','finance')));
GRANT SELECT,INSERT ON city_crm.meeting_cards TO city_crm_runtime;
COMMIT;

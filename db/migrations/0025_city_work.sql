BEGIN;
SET LOCAL lock_timeout='5s';
CREATE TABLE city_crm.work_profiles(
 organization_id uuid NOT NULL, user_id text NOT NULL DEFAULT current_setting('app.city_user_id'),
 display_name text NOT NULL CHECK(char_length(display_name) BETWEEN 1 AND 100),
 call_target int NOT NULL DEFAULT 0 CHECK(call_target BETWEEN 0 AND 1000),
 PRIMARY KEY(organization_id,user_id),
 FOREIGN KEY(organization_id,user_id) REFERENCES city_crm.members(organization_id,auth_user_id) ON DELETE CASCADE
);
CREATE TABLE city_crm.work_items(
 organization_id uuid NOT NULL REFERENCES city_crm.organizations(id),id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('board','to-do','ideas','callbacks','calendar')),
 title text NOT NULL CHECK(char_length(title) BETWEEN 1 AND 160),
 notes text NOT NULL DEFAULT '' CHECK(char_length(notes)<=3000),
 category text NOT NULL DEFAULT '' CHECK(char_length(category)<=80),
 stage text NOT NULL, priority integer NOT NULL CHECK(priority BETWEEN 1 AND 3),
 due_at timestamp, lead_id uuid, client_id uuid, assignee text,
 version int NOT NULL DEFAULT 1, archived boolean NOT NULL DEFAULT false,
 changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organization_id,id),
 FOREIGN KEY(organization_id,lead_id) REFERENCES city_crm.leads(organization_id,id),
 FOREIGN KEY(organization_id,client_id) REFERENCES city_crm.clients(organization_id,id),
 FOREIGN KEY(organization_id,assignee) REFERENCES city_crm.work_profiles(organization_id,user_id) ON DELETE SET NULL (assignee)
);
CREATE INDEX work_agenda ON city_crm.work_items(organization_id,kind,due_at) WHERE NOT archived;
CREATE TABLE city_crm.work_history(
 organization_id uuid NOT NULL, item_id uuid NOT NULL,version integer NOT NULL,
 actor text NOT NULL DEFAULT current_setting('app.city_user_id'), snapshot jsonb NOT NULL,
 at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organization_id,item_id,version),
 FOREIGN KEY(organization_id,item_id) REFERENCES city_crm.work_items(organization_id,id)
);
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['work_items','work_history','work_profiles'] LOOP
  EXECUTE format('ALTER TABLE city_crm.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE city_crm.%I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format($policy$CREATE POLICY work_read ON city_crm.%I FOR SELECT USING (
   organization_id::text=current_setting('app.city_org_id',true) AND EXISTS (
    SELECT 1 FROM city_crm.members m WHERE m.organization_id=%I.organization_id
     AND m.auth_user_id=current_setting('app.city_user_id',true)))$policy$,t,t);
  EXECUTE format($policy$CREATE POLICY work_write ON city_crm.%I FOR ALL USING (
   organization_id::text=current_setting('app.city_org_id',true) AND EXISTS (
    SELECT 1 FROM city_crm.members m WHERE m.organization_id=%I.organization_id
     AND m.auth_user_id=current_setting('app.city_user_id',true) AND m.role IN ('owner','admin','sales','operations','finance')
   ) %s)$policy$,t,t,CASE WHEN t='work_profiles' THEN 'AND user_id=current_setting(''app.city_user_id'',true)' ELSE '' END);
 END LOOP;
END $$;
GRANT SELECT,INSERT ON city_crm.work_items,city_crm.work_profiles,city_crm.work_history TO city_crm_runtime;
GRANT UPDATE(title,notes,category,stage,priority,due_at,lead_id,client_id,assignee,version,archived,changed_at)
 ON city_crm.work_items TO city_crm_runtime;
GRANT UPDATE(display_name,call_target) ON city_crm.work_profiles TO city_crm_runtime;
COMMIT;

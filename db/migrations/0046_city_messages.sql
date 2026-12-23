BEGIN;
SET LOCAL lock_timeout='5s';
ALTER TABLE city_crm.leads ADD COLUMN email text CHECK(char_length(email)<=254);
GRANT INSERT(email),SELECT(email) ON city_crm.leads TO city_crm_runtime;
ALTER TABLE city_crm.lead_followups ADD COLUMN callback_at timestamp,
  ADD COLUMN callback_phone text,
  ADD CONSTRAINT callback_day CHECK(callback_at IS NULL OR (callback_at::date=contact_on AND activated_at IS NOT NULL));
CREATE TABLE city_crm.message_links(
 organization_id uuid NOT NULL REFERENCES city_crm.organizations(id),
 token text NOT NULL,url text NOT NULL,expires timestamptz NOT NULL,
 PRIMARY KEY(organization_id,token)
);
CREATE TABLE city_crm.message_blocks(
 organization_id uuid NOT NULL REFERENCES city_crm.organizations(id),
 destination text NOT NULL, lead_id uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,destination), FOREIGN KEY(organization_id,lead_id) REFERENCES city_crm.leads(organization_id,id)
);
CREATE INDEX due_callbacks ON city_crm.lead_followups(organization_id,callback_at)
 WHERE callback_at IS NOT NULL AND cancelled_at IS NULL;
ALTER TABLE city_crm.push_templates DROP CONSTRAINT push_templates_template_key_check;
ALTER TABLE city_crm.push_templates ADD CONSTRAINT push_templates_template_key_check CHECK(template_key IN (
 'lead','followup','callback','orange','red','converted','offer','deposit',
 'bank','nexi','cash','other','receipt','invoice','test'));
-- The worker only needs the submitting account, never the recipient list or secrets.
CREATE TABLE city_crm.message_batches(
 organization_id uuid NOT NULL REFERENCES city_crm.organizations(id),
 id uuid NOT NULL, actor text NOT NULL DEFAULT current_setting('app.city_user_id'),
 channel text NOT NULL CHECK(channel IN ('sms','email')), audience text NOT NULL CHECK(audience IN ('clients','leads','all','single')),
 digest text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), finished boolean NOT NULL DEFAULT false,
 PRIMARY KEY(organization_id,id)
);
CREATE TABLE city_crm.message_queue(
 organization_id uuid NOT NULL, batch uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(),
 seq bigint GENERATED ALWAYS AS IDENTITY (START WITH 3000000000000),
 source text NOT NULL CHECK(source IN ('client','lead')), target uuid NOT NULL, address text NOT NULL,
 payload text, state text NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','sending','accepted','failed','unknown','skipped','cancelled')),
 changed_at timestamptz NOT NULL DEFAULT now(), detail text,
 PRIMARY KEY(organization_id,id), UNIQUE(organization_id,batch,address),
 FOREIGN KEY(organization_id,batch) REFERENCES city_crm.message_batches(organization_id,id)
);
CREATE INDEX message_pending ON city_crm.message_queue(organization_id,batch,state,seq);
CREATE INDEX message_batches_recent ON city_crm.message_batches(organization_id,created_at DESC);
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['message_links','message_blocks','message_batches','message_queue'] LOOP
  EXECUTE format('ALTER TABLE city_crm.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE city_crm.%I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('CREATE POLICY message_access ON city_crm.%I USING(
   organization_id::text=current_setting(''app.city_org_id'',true) AND EXISTS(
    SELECT 1 FROM city_crm.members m WHERE m.organization_id=%I.organization_id
    AND m.auth_user_id=current_setting(''app.city_user_id'',true) AND m.role IN (%s)))',t,t,
    CASE WHEN t='message_blocks' THEN '''owner'',''admin'',''sales''' ELSE '''owner'',''admin''' END);
  EXECUTE format('GRANT SELECT,INSERT ON city_crm.%I TO city_crm_runtime',t);
 END LOOP;
END $$;
GRANT UPDATE(expires) ON city_crm.message_links TO city_crm_runtime;
CREATE POLICY message_resolve ON city_crm.message_links FOR SELECT USING(
 organization_id::text=current_setting('app.city_org_id',true) AND EXISTS(
 SELECT 1 FROM city_crm.members m WHERE m.organization_id=message_links.organization_id
 AND m.auth_user_id=current_setting('app.city_user_id',true) AND m.role='finance'));
CREATE POLICY message_worker ON city_crm.message_batches FOR SELECT USING(
 organization_id::text=current_setting('app.city_org_id',true) AND EXISTS(
 SELECT 1 FROM city_crm.members m WHERE m.organization_id=message_batches.organization_id
 AND m.auth_user_id=current_setting('app.city_user_id',true) AND m.role='finance'));
GRANT UPDATE(finished) ON city_crm.message_batches TO city_crm_runtime;
GRANT UPDATE(state,changed_at,payload,detail) ON city_crm.message_queue TO city_crm_runtime;
COMMIT;

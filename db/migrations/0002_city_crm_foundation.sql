-- ILUMA CITY, Phase 1: isolated CRM core. One-time migration.
-- Apply ONLY to CITY PostgreSQL after a verified backup and auth review.
-- Does not modify public.user, public.session, Finance or BackStage.
BEGIN;
-- Provision these roles separately via reviewed ops, using secure credentials.
-- Fail BEFORE creating tables if the runtime role is absent or privileged.
DO $$
DECLARE candidate RECORD;
BEGIN
  FOR candidate IN
    SELECT rolname, rolsuper, rolbypassrls FROM pg_roles
    WHERE rolname IN ('city_auth_runtime', 'city_crm_runtime')
  LOOP
    IF candidate.rolsuper OR candidate.rolbypassrls THEN
      RAISE EXCEPTION 'CITY runtime DB role % must not have SUPERUSER or BYPASSRLS', candidate.rolname;
    END IF;
  END LOOP;
  IF (SELECT count(*) FROM pg_roles WHERE rolname IN ('city_auth_runtime','city_crm_runtime')) <> 2 THEN
    RAISE EXCEPTION 'Provision both least-privilege runtime roles before CRM migration';
  END IF;
END $$;
CREATE SCHEMA city_crm;

CREATE TABLE city_crm.organizations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 160),
 created_at timestamptz NOT NULL DEFAULT now()
);

-- User IDs are Better Auth-style TEXT. Do not FK to public.user before review.
CREATE TABLE city_crm.members (
 organization_id uuid NOT NULL REFERENCES city_crm.organizations(id),
 auth_user_id text NOT NULL,
 role text NOT NULL CHECK (role IN ('owner','admin','sales','operations','finance','viewer')),
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,auth_user_id)
);
CREATE INDEX city_members_by_user ON city_crm.members(auth_user_id);

CREATE TABLE city_crm.clients (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES city_crm.organizations(id),
 name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200),
 backstage_reference text,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(organization_id,id)
);

CREATE TABLE city_crm.leads (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES city_crm.organizations(id),
 client_id uuid,
 company_name text NOT NULL CHECK (char_length(company_name) BETWEEN 1 AND 200),
 city text CHECK (char_length(city) <= 120),
 phone text CHECK (char_length(phone) <= 60),
 source text CHECK (char_length(source) <= 120),
 status text NOT NULL DEFAULT 'to_call'
   CHECK (status IN ('to_call','retry','booked','qualified','lost')),
 idempotency_key text NOT NULL CHECK (char_length(idempotency_key) BETWEEN 16 AND 128),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(organization_id,client_id) REFERENCES city_crm.clients(organization_id,id),
 UNIQUE(organization_id,id),
 UNIQUE(organization_id,idempotency_key)
);
CREATE INDEX city_leads_by_status ON city_crm.leads(organization_id,status,created_at DESC);

CREATE TABLE city_crm.activities (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES city_crm.organizations(id),
 lead_id uuid,
 client_id uuid,
 actor_user_id text NOT NULL,
 kind text NOT NULL CHECK (kind IN ('call','message','meeting','note','status_change')),
 outcome text CHECK (char_length(outcome) <= 60),
 note text CHECK (char_length(note) <= 3000),
 idempotency_key text NOT NULL CHECK (char_length(idempotency_key) BETWEEN 16 AND 128),
 occurred_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(organization_id,lead_id) REFERENCES city_crm.leads(organization_id,id),
 FOREIGN KEY(organization_id,client_id) REFERENCES city_crm.clients(organization_id,id),
 UNIQUE(organization_id,idempotency_key)
);
CREATE INDEX city_activities_by_lead ON city_crm.activities(organization_id,lead_id,occurred_at DESC);

-- Force RLS even for the application table owner.
-- Inside EVERY server transaction, set app.city_user_id from verified session,
-- verify membership, then set app.city_org_id from that membership.
ALTER TABLE city_crm.organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE city_crm.organizations FORCE ROW LEVEL SECURITY;
ALTER TABLE city_crm.members ENABLE ROW LEVEL SECURITY;
ALTER TABLE city_crm.members FORCE ROW LEVEL SECURITY;
ALTER TABLE city_crm.clients ENABLE ROW LEVEL SECURITY;
ALTER TABLE city_crm.clients FORCE ROW LEVEL SECURITY;
ALTER TABLE city_crm.leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE city_crm.leads FORCE ROW LEVEL SECURITY;
ALTER TABLE city_crm.activities ENABLE ROW LEVEL SECURITY;
ALTER TABLE city_crm.activities FORCE ROW LEVEL SECURITY;

CREATE POLICY city_org_tenant ON city_crm.organizations FOR ALL
 USING (id = NULLIF(current_setting('app.city_org_id',true),'')::uuid)
 WITH CHECK (id = NULLIF(current_setting('app.city_org_id',true),'')::uuid);

CREATE POLICY city_members_self ON city_crm.members FOR SELECT
 USING (auth_user_id = current_setting('app.city_user_id',true));
-- Membership provisioning must be performed by a separate privileged DBA.

CREATE POLICY city_clients_tenant ON city_crm.clients FOR ALL
 USING (organization_id = NULLIF(current_setting('app.city_org_id',true),'')::uuid)
 WITH CHECK (organization_id = NULLIF(current_setting('app.city_org_id',true),'')::uuid);

CREATE POLICY city_leads_read ON city_crm.leads FOR SELECT
 USING (organization_id = NULLIF(current_setting('app.city_org_id',true),'')::uuid);
CREATE POLICY city_leads_insert ON city_crm.leads FOR INSERT
 WITH CHECK (
  organization_id = NULLIF(current_setting('app.city_org_id',true),'')::uuid
  AND EXISTS (
    SELECT 1 FROM city_crm.members m
    WHERE m.organization_id = leads.organization_id
      AND m.auth_user_id = current_setting('app.city_user_id',true)
      AND m.role IN ('owner','admin','sales')
  )
);

CREATE POLICY city_activities_tenant ON city_crm.activities FOR ALL
 USING (organization_id = NULLIF(current_setting('app.city_org_id',true),'')::uuid)
 WITH CHECK (organization_id = NULLIF(current_setting('app.city_org_id',true),'')::uuid);

-- Minimal permissions for first leads GET/POST slice; no UPDATE/DELETE.
-- The dedicated owner/migration identity is NOT used by the web app.
GRANT USAGE ON SCHEMA city_crm TO city_crm_runtime;
GRANT SELECT ON city_crm.organizations, city_crm.members,
                city_crm.clients, city_crm.leads TO city_crm_runtime;
GRANT INSERT ON city_crm.leads, city_crm.activities TO city_crm_runtime;

COMMIT;

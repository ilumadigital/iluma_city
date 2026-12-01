-- CITY R5: real Clients, archive, revision/audit and association to existing Leads.
-- Additive, transactional; no changes to Better Auth tables or existing data.
\set ON_ERROR_STOP on
BEGIN;
DO $$
BEGIN
 IF current_database() !~ '^iluma_city(_[a-z0-9]+)?$'
    OR to_regclass('city_crm.clients') IS NULL
    OR to_regclass('city_crm.leads') IS NULL
    OR to_regclass('city_crm.lead_changes') IS NULL
    OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='city_crm_runtime'
                   AND NOT rolsuper AND NOT rolbypassrls)
 THEN RAISE EXCEPTION 'STOP: restricted CITY CRM R4 prerequisite missing'; END IF;
END $$;

ALTER TABLE city_crm.clients
  ADD COLUMN email text CHECK (char_length(email) <= 254),
  ADD COLUMN phone text CHECK (char_length(phone) <= 60),
  ADD COLUMN city text CHECK (char_length(city) <= 120),
  ADD COLUMN notes text CHECK (char_length(notes) <= 2000),
  ADD COLUMN version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN edited_at timestamptz,
  ADD COLUMN edited_by text,
  ADD COLUMN deleted_at timestamptz,
  ADD COLUMN deleted_by text,
  ADD COLUMN idempotency_key text CHECK (idempotency_key IS NULL OR char_length(idempotency_key) BETWEEN 16 AND 128);
CREATE UNIQUE INDEX city_clients_idempotency_unique
  ON city_crm.clients (organization_id,idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- Original client tenant policy is permissive: restrict writes by actual
-- authenticated membership from the RLS context, not user-supplied values.
CREATE POLICY city_clients_insert_member ON city_crm.clients
  AS RESTRICTIVE FOR INSERT
  WITH CHECK (
    organization_id = NULLIF(current_setting('app.city_org_id',true),'')::uuid
    AND EXISTS (
      SELECT 1 FROM city_crm.members m
      WHERE m.organization_id = clients.organization_id
        AND m.auth_user_id = current_setting('app.city_user_id',true)
        AND m.role IN ('owner','admin','sales')
    )
  );

CREATE POLICY city_clients_update_member ON city_crm.clients
  AS RESTRICTIVE FOR UPDATE
  USING (
    organization_id = NULLIF(current_setting('app.city_org_id',true),'')::uuid
    AND deleted_at IS NULL
    AND EXISTS (
      SELECT 1 FROM city_crm.members m
      WHERE m.organization_id = clients.organization_id
        AND m.auth_user_id = current_setting('app.city_user_id',true)
        AND m.role IN ('owner','admin','sales')
    )
  )
  WITH CHECK (
    organization_id = NULLIF(current_setting('app.city_org_id',true),'')::uuid
    AND (deleted_at IS NULL OR deleted_by = current_setting('app.city_user_id',true))
    AND EXISTS (
      SELECT 1 FROM city_crm.members m
      WHERE m.organization_id = clients.organization_id
        AND m.auth_user_id = current_setting('app.city_user_id',true)
        AND m.role IN ('owner','admin','sales')
    )
  );

GRANT INSERT (organization_id,name,email,phone,city,notes,backstage_reference,idempotency_key)
  ON city_crm.clients TO city_crm_runtime;
GRANT UPDATE (name,email,phone,city,notes,backstage_reference,version,updated_at,edited_at,edited_by,deleted_at,deleted_by)
  ON city_crm.clients TO city_crm_runtime;
-- Explicitly do NOT grant DELETE on clients.

-- Link existing active Leads to an active Client, but do not grant changing
-- organization_id, id, status or deleting rows to the app.
GRANT UPDATE (client_id) ON city_crm.leads TO city_crm_runtime;

-- A durable, append-only audit ledger for client updates and lead linking.
CREATE TABLE city_crm.client_changes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  client_id uuid NOT NULL,
  actor_user_id text NOT NULL,
  action text NOT NULL CHECK (action IN ('create','edit','delete','link_lead')),
  request_payload jsonb NOT NULL,
  before_state jsonb NOT NULL,
  after_state jsonb NOT NULL,
  idempotency_key text NOT NULL CHECK (char_length(idempotency_key) BETWEEN 16 AND 128),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id,client_id) REFERENCES city_crm.clients(organization_id,id),
  UNIQUE (organization_id,idempotency_key)
);
CREATE INDEX city_client_changes_by_client
  ON city_crm.client_changes(organization_id,client_id,created_at DESC);
ALTER TABLE city_crm.client_changes ENABLE ROW LEVEL SECURITY;
ALTER TABLE city_crm.client_changes FORCE ROW LEVEL SECURITY;
CREATE POLICY city_client_changes_read ON city_crm.client_changes
  FOR SELECT USING (organization_id = NULLIF(current_setting('app.city_org_id',true),'')::uuid);
CREATE POLICY city_client_changes_insert ON city_crm.client_changes
  FOR INSERT WITH CHECK (
    organization_id = NULLIF(current_setting('app.city_org_id',true),'')::uuid
    AND actor_user_id = current_setting('app.city_user_id',true)
    AND EXISTS (
      SELECT 1 FROM city_crm.members m
      WHERE m.organization_id = client_changes.organization_id
        AND m.auth_user_id = current_setting('app.city_user_id',true)
        AND m.role IN ('owner','admin','sales')
    )
  );
GRANT SELECT, INSERT ON city_crm.client_changes TO city_crm_runtime;
-- App has no UPDATE/DELETE on the immutable client ledger.
COMMIT;

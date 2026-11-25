-- ILUMA CITY persistent Leads v1; independent from Finance and BackStage.
-- Only apply to the NEW database named iluma_city.
-- This migration intentionally does not execute the old db/0001_city_core.sql draft.
BEGIN;
CREATE TABLE IF NOT EXISTS city_schema_migrations (
  version text PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS city_organizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9-]{2,64}$'),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 150),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS city_organization_members (
  organization_id uuid NOT NULL REFERENCES city_organizations(id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('owner', 'admin', 'viewer')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, user_id)
);
CREATE TABLE IF NOT EXISTS city_leads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES city_organizations(id),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 150),
  city text NOT NULL DEFAULT '' CHECK (length(city) <= 100),
  phone text NOT NULL DEFAULT '' CHECK (length(phone) <= 60),
  source text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','referral','website','csv')),
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new','contacted','qualified','won','lost')),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_by text NOT NULL REFERENCES "user"(id),
  updated_by text NOT NULL REFERENCES "user"(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS city_leads_org_updated_idx
  ON city_leads (organization_id, updated_at DESC, id);
CREATE TABLE IF NOT EXISTS city_audit_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES city_organizations(id),
  actor_user_id text NOT NULL REFERENCES "user"(id),
  entity_type text NOT NULL CHECK (entity_type IN ('lead')),
  entity_id uuid NOT NULL,
  action text NOT NULL CHECK (action IN ('create','status_change')),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS city_audit_org_created_idx
  ON city_audit_events (organization_id, created_at DESC);
INSERT INTO city_schema_migrations(version) VALUES ('0002_city_leads')
ON CONFLICT (version) DO NOTHING;
COMMIT;

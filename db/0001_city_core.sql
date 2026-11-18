-- ILUMA CITY schema DRAFT. Do not apply against the existing ILUMA Finance database.
-- Authentication, RLS, migrations and authorization are NOT implemented.
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE TABLE organizations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 name text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE members (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES organizations(id),
 auth_subject text NOT NULL,
 role text NOT NULL CHECK(role IN ('owner','admin','sales','operations','finance','viewer')),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(organization_id,auth_subject)
);
CREATE TABLE clients (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES organizations(id),
 name text NOT NULL,
 kind text NOT NULL DEFAULT 'company',
 notes text,
 backstage_reference text,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE contacts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 client_id uuid NOT NULL REFERENCES clients(id),
 full_name text NOT NULL,
 email text,
 phone text
);
CREATE TABLE leads (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES organizations(id),
 client_id uuid REFERENCES clients(id),
 company_name text NOT NULL,
 city text,
 phone text,
 source text,
 status text NOT NULL DEFAULT 'to_call',
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE activities (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES organizations(id),
 lead_id uuid REFERENCES leads(id),
 client_id uuid REFERENCES clients(id),
 kind text NOT NULL,
 outcome text,
 occurred_at timestamptz NOT NULL DEFAULT now(),
 note text
);
CREATE TABLE appointments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES organizations(id),
 client_id uuid REFERENCES clients(id),
 lead_id uuid REFERENCES leads(id),
 start_at timestamptz NOT NULL,
 outcome text,
 value_cents bigint CHECK (value_cents >= 0),
 note text
);
CREATE TABLE opportunities (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES organizations(id),
 client_id uuid NOT NULL REFERENCES clients(id),
 title text NOT NULL,
 stage text NOT NULL,
 value_cents bigint NOT NULL DEFAULT 0 CHECK (value_cents >= 0),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE tasks (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES organizations(id),
 client_id uuid REFERENCES clients(id),
 title text NOT NULL,
 category text NOT NULL DEFAULT 'general',
 priority text CHECK(priority IN ('low','medium','high')),
 due_at timestamptz,
 completed_at timestamptz
);
CREATE TABLE callbacks (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES organizations(id),
 lead_id uuid REFERENCES leads(id),
 client_id uuid REFERENCES clients(id),
 due_at timestamptz NOT NULL,
 status text NOT NULL DEFAULT 'pending',
 note text
);
CREATE TABLE charges (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES organizations(id),
 client_id uuid NOT NULL REFERENCES clients(id),
 opportunity_id uuid REFERENCES opportunities(id),
 kind text NOT NULL CHECK(kind IN ('one_time','monthly','renewal')),
 amount_cents bigint NOT NULL CHECK(amount_cents >= 0),
 due_date date,
 status text NOT NULL DEFAULT 'open',
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE payments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES organizations(id),
 charge_id uuid NOT NULL REFERENCES charges(id),
 amount_cents bigint NOT NULL CHECK (amount_cents > 0),
 paid_at timestamptz NOT NULL,
 method text,
 note text
);
CREATE TABLE expenses (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES organizations(id),
 category text NOT NULL,
 amount_cents bigint NOT NULL CHECK (amount_cents >= 0),
 occurred_on date NOT NULL,
 recurring boolean NOT NULL DEFAULT false
);
CREATE TABLE audit_events (
 id bigserial PRIMARY KEY,
 organization_id uuid NOT NULL REFERENCES organizations(id),
 actor_subject text NOT NULL,
 event_type text NOT NULL,
 entity_type text NOT NULL,
 entity_id uuid,
 occurred_at timestamptz NOT NULL DEFAULT now(),
 metadata jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX ON leads(organization_id,status);
CREATE INDEX ON appointments(organization_id,start_at);
CREATE INDEX ON tasks(organization_id,completed_at);
CREATE INDEX ON charges(organization_id,due_date);
CREATE INDEX ON audit_events(organization_id,occurred_at);
-- Security gate: no CRUD API until auth + row isolation policies are implemented and tested.

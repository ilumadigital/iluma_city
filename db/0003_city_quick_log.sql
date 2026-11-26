-- ILUMA CITY persistent Quick Log v1; execute only in the isolated iluma_city database.
BEGIN;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM city_schema_migrations WHERE version = '0002_city_leads') THEN
    RAISE EXCEPTION 'CITY Leads migration 0002 is required';
  END IF;
END $$;

-- A two-column FK prevents an activity for one organization from linking to another organization's lead.
CREATE UNIQUE INDEX IF NOT EXISTS city_leads_org_id_uq ON city_leads (organization_id, id);

CREATE TABLE IF NOT EXISTS city_lead_activities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES city_organizations(id),
  lead_id uuid NOT NULL,
  actor_user_id text NOT NULL REFERENCES "user"(id),
  outcome text NOT NULL CHECK(outcome IN ('booked','email_sent','no_answer','follow_up')),
  note text NOT NULL DEFAULT '' CHECK(length(note) <= 2000),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT city_lead_activities_org_lead_fk
    FOREIGN KEY (organization_id, lead_id) REFERENCES city_leads(organization_id, id)
);
CREATE INDEX IF NOT EXISTS city_lead_activities_org_occurred_idx
  ON city_lead_activities (organization_id, occurred_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS city_lead_activities_lead_idx
  ON city_lead_activities (organization_id, lead_id, occurred_at DESC);
INSERT INTO city_schema_migrations (version) VALUES ('0003_city_quick_log')
ON CONFLICT (version) DO NOTHING;
COMMIT;

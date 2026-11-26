-- CI-only disposable PostgreSQL schema integrity test. No production secrets/data.
DO $$
DECLARE
  first_org uuid;
  other_org uuid;
  lead_first uuid;
  lead_other uuid;
  fk_rejected boolean := false;
BEGIN
  INSERT INTO "user"(id,role) VALUES ('fixture-admin','admin');
  INSERT INTO city_organizations(slug,name) VALUES ('fixture-a','Fixture A') RETURNING id INTO first_org;
  INSERT INTO city_organizations(slug,name) VALUES ('fixture-b','Fixture B') RETURNING id INTO other_org;
  INSERT INTO city_leads(organization_id,name,created_by,updated_by)
    VALUES (first_org,'First fixture lead','fixture-admin','fixture-admin')
    RETURNING id INTO lead_first;
  INSERT INTO city_leads(organization_id,name,created_by,updated_by)
    VALUES (other_org,'Second fixture lead','fixture-admin','fixture-admin')
    RETURNING id INTO lead_other;
  INSERT INTO city_lead_activities(organization_id,lead_id,actor_user_id,outcome)
    VALUES (first_org,lead_first,'fixture-admin','booked');
  BEGIN
    INSERT INTO city_lead_activities(organization_id,lead_id,actor_user_id,outcome)
      VALUES (first_org,lead_other,'fixture-admin','booked');
  EXCEPTION WHEN foreign_key_violation THEN
    fk_rejected := true;
  END;
  IF NOT fk_rejected THEN
    RAISE EXCEPTION 'SECURITY FAILURE: accepted activity referencing another organization';
  END IF;
  IF (SELECT count(*) FROM city_lead_activities) != 1 THEN
    RAISE EXCEPTION 'Unexpected activity count';
  END IF;
  RAISE NOTICE 'CITY tenant-safe Quick Log FK: PASS';
END $$;

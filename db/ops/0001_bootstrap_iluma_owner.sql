-- ILUMA CITY: explicit one-time DBA provisioning for CRM only.
-- Run with reviewed DBA identity ONLY after backup and cutover.
-- Does not change public auth tables, production sessions, Finance or BackStage.
\set ON_ERROR_STOP on
BEGIN;
DO $$
DECLARE
  owner_id text;
  org_id uuid;
  selected_count integer;
BEGIN
  IF current_database() <> 'iluma_city' THEN
    RAISE EXCEPTION 'STOP: wrong database';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_roles WHERE rolname=current_user AND rolsuper AND rolbypassrls
  ) THEN
    RAISE EXCEPTION 'STOP: one-time organization bootstrap requires reviewed privileged DBA';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('iluma-city-crm-bootstrap-2026'));
  IF EXISTS (SELECT 1 FROM city_crm.organizations)
    OR EXISTS (SELECT 1 FROM city_crm.members) THEN
    RAISE EXCEPTION 'STOP: existing CRM organization/member; manual review required';
  END IF;
  SELECT count(*), min(id) INTO selected_count, owner_id
    FROM public."user"
    WHERE role = 'admin' AND "twoFactorEnabled" IS TRUE
      AND COALESCE(banned,false) IS FALSE;
  IF selected_count <> 1 THEN
    RAISE EXCEPTION 'STOP: exactly one enabled 2FA administrator required; found %',selected_count;
  END IF;
  INSERT INTO city_crm.organizations (name)
    VALUES ('ILUMA DIGITAL') RETURNING id INTO org_id;
  INSERT INTO city_crm.members (organization_id,auth_user_id,role)
    VALUES (org_id,owner_id,'owner');
END $$;
COMMIT;

-- No personal data printed. New rows remain private to configured CRM tenant.
SELECT count(*) AS organizations FROM city_crm.organizations;
SELECT count(*) AS members FROM city_crm.members;

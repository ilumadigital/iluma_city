BEGIN;
SET LOCAL lock_timeout='5s';
-- This role cannot log in. Only the two routines below may use its limited privileges.
CREATE ROLE city_team_operator NOLOGIN NOSUPERUSER NOINHERIT NOCREATEDB NOCREATEROLE NOBYPASSRLS;
GRANT USAGE,CREATE ON SCHEMA city_crm TO city_team_operator;
GRANT SELECT, INSERT, UPDATE(role), DELETE ON city_crm.members TO city_team_operator;
CREATE POLICY team_operator_members ON city_crm.members TO city_team_operator USING(true) WITH CHECK(true);
CREATE TABLE city_crm.team_invitations (
 organization_id uuid NOT NULL REFERENCES city_crm.organizations(id),
 id uuid NOT NULL DEFAULT gen_random_uuid(),email text NOT NULL CHECK(length(email) BETWEEN 3 AND 254),
 role text NOT NULL CHECK(role IN ('admin','sales','operations','finance','viewer')),
 token_hash text NOT NULL UNIQUE CHECK(token_hash ~ '^[0-9a-f]{64}$'),
 invited_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL DEFAULT now()+interval '48 hours',
 accepted_by text, accepted_at timestamptz, revoked_at timestamptz,
 PRIMARY KEY(organization_id,id)
);
CREATE UNIQUE INDEX team_open_invitation ON city_crm.team_invitations(organization_id,email)
 WHERE accepted_at IS NULL AND revoked_at IS NULL;
CREATE TABLE city_crm.team_history (
 organization_id uuid NOT NULL REFERENCES city_crm.organizations(id),
 id uuid NOT NULL DEFAULT gen_random_uuid(),actor text NOT NULL,subject text NOT NULL,
 action text NOT NULL,old_role text,new_role text,at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organization_id,id)
);
ALTER TABLE city_crm.team_invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE city_crm.team_invitations FORCE ROW LEVEL SECURITY;
ALTER TABLE city_crm.team_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE city_crm.team_history FORCE ROW LEVEL SECURITY;
CREATE POLICY operator_invites ON city_crm.team_invitations TO city_team_operator USING(true) WITH CHECK(true);
CREATE POLICY operator_history ON city_crm.team_history TO city_team_operator USING(true) WITH CHECK(true);
GRANT SELECT,INSERT,UPDATE(accepted_at,accepted_by,revoked_at) ON city_crm.team_invitations TO city_team_operator;
GRANT SELECT,INSERT ON city_crm.team_history TO city_team_operator;
-- Direct access by the runtime is denied. These grants also allow the deployment privilege check.
GRANT SELECT ON city_crm.team_invitations,city_crm.team_history TO city_crm_runtime;

CREATE FUNCTION city_crm.team_manage(op text, target text, desired text, expected text, digest text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
 org uuid:=nullif(current_setting('app.city_org_id',true),'')::uuid;
 actor_id text:=current_setting('app.city_user_id',true);
 privilege text; prev text; rec uuid;
BEGIN
 IF op<>'list' THEN PERFORM pg_advisory_xact_lock(hashtextextended('team:'||org,0)); END IF;
 SELECT role INTO privilege FROM city_crm.members WHERE organization_id=org AND auth_user_id=actor_id;
 IF privilege IS NULL OR privilege NOT IN ('owner','admin') THEN RAISE insufficient_privilege; END IF;
 IF op='list' THEN
  RETURN jsonb_build_object('role',privilege,'actor',actor_id,
   'members',coalesce((SELECT jsonb_agg(jsonb_build_object('user',m.auth_user_id,'role',m.role,'email',(
       SELECT i.email FROM city_crm.team_invitations i WHERE i.organization_id=org AND i.accepted_by=m.auth_user_id
       ORDER BY i.accepted_at DESC LIMIT 1)) ORDER BY m.created_at)
    FROM city_crm.members m WHERE m.organization_id=org),'[]'),
   'pending',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'email',email,'role',role,'expires',expires_at) ORDER BY created_at DESC)
    FROM city_crm.team_invitations WHERE organization_id=org AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at>now()),'[]'),
   'history',coalesce((SELECT jsonb_agg(h ORDER BY h.at DESC) FROM (SELECT actor,subject,action,old_role,new_role,at
     FROM city_crm.team_history WHERE organization_id=org ORDER BY at DESC LIMIT 30) h),'[]'));
 END IF;
 IF privilege<>'owner' THEN RAISE insufficient_privilege; END IF;
 IF op IN ('invite','role') AND (desired IS NULL OR desired NOT IN ('admin','sales','operations','finance','viewer')) THEN RAISE insufficient_privilege; END IF;
 IF op='invite' THEN
  UPDATE city_crm.team_invitations SET revoked_at=now() WHERE organization_id=org AND email=target AND revoked_at IS NULL AND accepted_at IS NULL;
  INSERT INTO city_crm.team_invitations(organization_id,email,role,token_hash,invited_by)
   VALUES(org,target,desired,digest,actor_id) RETURNING id INTO rec;
 ELSIF op='revoke' THEN
  UPDATE city_crm.team_invitations SET revoked_at=now() WHERE organization_id=org AND id=target::uuid
   AND revoked_at IS NULL AND accepted_at IS NULL RETURNING email INTO target;
  IF NOT FOUND THEN RETURN NULL; END IF;
 ELSIF op IN ('remove','role') THEN
  SELECT role INTO prev FROM city_crm.members WHERE organization_id=org AND auth_user_id=target FOR UPDATE;
  IF target=actor_id OR prev='owner' THEN RAISE insufficient_privilege; END IF;
  IF prev IS NULL OR prev IS DISTINCT FROM expected THEN RETURN NULL; END IF;
  IF op='remove' THEN
   DELETE FROM city_crm.members WHERE organization_id=org AND auth_user_id=target;
  ELSE
   UPDATE city_crm.members SET role=desired WHERE organization_id=org AND auth_user_id=target;
  END IF;
 ELSE RAISE insufficient_privilege; END IF;
 INSERT INTO city_crm.team_history(organization_id,actor,subject,action,old_role,new_role) VALUES(org,actor_id,target,op,prev,desired);
 RETURN jsonb_build_object('ok',true,'id',rec);
END $$;

CREATE FUNCTION city_crm.team_redeem(digest text, address text, enroll boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
 actor_id text:=nullif(current_setting('app.city_user_id',true),'');
 invitation city_crm.team_invitations%ROWTYPE; org uuid;
BEGIN
 SELECT organization_id INTO org FROM city_crm.team_invitations WHERE token_hash=digest AND email=address;
 IF org IS NULL THEN RETURN false; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('team:'||org,0));
 SELECT * INTO invitation FROM city_crm.team_invitations i WHERE token_hash=digest AND email=address AND expires_at>clock_timestamp()
 AND accepted_at IS NULL AND revoked_at IS NULL AND EXISTS (SELECT 1 FROM city_crm.members m WHERE m.organization_id=i.organization_id
 AND m.auth_user_id=i.invited_by AND m.role='owner') FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 IF NOT enroll THEN RETURN true; END IF;
 IF actor_id IS NULL THEN RETURN false; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('membership:'||actor_id,0));
 IF EXISTS(SELECT 1 FROM city_crm.members WHERE auth_user_id=actor_id) THEN RETURN false; END IF;
 INSERT INTO city_crm.members(organization_id,auth_user_id,role) VALUES(org,actor_id,invitation.role);
 UPDATE city_crm.team_invitations SET accepted_at=now(),accepted_by=actor_id WHERE id=invitation.id AND organization_id=org;
 INSERT INTO city_crm.team_history(organization_id,actor,subject,action,new_role) VALUES(org,actor_id,address,'accept',invitation.role);
 RETURN true;
END $$;
ALTER FUNCTION city_crm.team_manage(text,text,text,text,text) OWNER TO city_team_operator;
ALTER FUNCTION city_crm.team_redeem(text,text,boolean) OWNER TO city_team_operator;
REVOKE CREATE ON SCHEMA city_crm FROM city_team_operator;
REVOKE ALL ON FUNCTION city_crm.team_manage(text,text,text,text,text),city_crm.team_redeem(text,text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION city_crm.team_manage(text,text,text,text,text),city_crm.team_redeem(text,text,boolean) TO city_crm_runtime;

CREATE TABLE city_crm.team_notices(
 organization_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(),recipient text,
 author text NOT NULL DEFAULT current_setting('app.city_user_id'),body text NOT NULL CHECK(length(body) BETWEEN 1 AND 700),
 created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(organization_id,id),
 FOREIGN KEY(organization_id,recipient) REFERENCES city_crm.members(organization_id,auth_user_id) ON DELETE CASCADE
);
CREATE TABLE city_crm.notice_reads(
 organization_id uuid NOT NULL,recipient text NOT NULL DEFAULT current_setting('app.city_user_id'),
 notice text NOT NULL CHECK(length(notice) BETWEEN 1 AND 120), seen_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,recipient,notice),
 FOREIGN KEY(organization_id,recipient) REFERENCES city_crm.members(organization_id,auth_user_id) ON DELETE CASCADE
);
ALTER TABLE city_crm.team_notices ENABLE ROW LEVEL SECURITY;
ALTER TABLE city_crm.team_notices FORCE ROW LEVEL SECURITY;
ALTER TABLE city_crm.notice_reads ENABLE ROW LEVEL SECURITY;
ALTER TABLE city_crm.notice_reads FORCE ROW LEVEL SECURITY;
CREATE POLICY own_notices ON city_crm.team_notices FOR SELECT USING(
 organization_id::text=current_setting('app.city_org_id',true) AND (recipient IS NULL OR recipient=current_setting('app.city_user_id',true))
 AND EXISTS(SELECT 1 FROM city_crm.members m WHERE m.organization_id=team_notices.organization_id AND m.auth_user_id=current_setting('app.city_user_id',true)));
CREATE POLICY send_notice ON city_crm.team_notices FOR INSERT WITH CHECK(
 organization_id::text=current_setting('app.city_org_id',true) AND author=current_setting('app.city_user_id',true)
 AND EXISTS(SELECT 1 FROM city_crm.members m WHERE m.organization_id=team_notices.organization_id AND m.auth_user_id=author AND m.role IN ('owner','admin')));
CREATE POLICY personal_reads ON city_crm.notice_reads USING(
 organization_id::text=current_setting('app.city_org_id',true) AND recipient=current_setting('app.city_user_id',true));
GRANT SELECT,INSERT ON city_crm.team_notices,city_crm.notice_reads TO city_crm_runtime;
CREATE INDEX city_work_inbox ON city_crm.work_items(organization_id,assignee,changed_at DESC) WHERE NOT archived;
CREATE INDEX city_notice_inbox ON city_crm.team_notices(organization_id,created_at DESC);
CREATE INDEX city_contact_history ON city_crm.activities(organization_id,lead_id,occurred_at DESC) WHERE deleted_at IS NULL;
COMMIT;

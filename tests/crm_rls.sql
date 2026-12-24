-- CI-only database security acceptance test.
-- Run against an isolated throwaway PostgreSQL 16 database, never production.
-- The current connection is test postgres superuser; SET ROLE tests restrictions.
\set ON_ERROR_STOP on

CREATE ROLE city_auth_runtime WITH LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
CREATE ROLE city_crm_runtime WITH LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
\i db/migrations/0002_city_crm_foundation.sql
\i db/migrations/0003_city_lead_status_and_quick_log.sql
\i db/migrations/0004_city_activity_crud_audit.sql
\i db/migrations/0005_city_leads_crud_audit.sql
\i db/migrations/0006_city_clients_crud.sql
\i db/migrations/0007_city_integration_settings.sql
\i db/migrations/0008_city_client_billing_profiles.sql
\i db/migrations/0009_city_client_vat_checks.sql
\i db/migrations/0010_city_client_registry_import.sql
\i db/migrations/0011_city_invoice_receipts.sql
\i db/migrations/0012_city_receipt_batches.sql
\i db/migrations/0013_city_financial_core.sql
\i db/migrations/0014_city_financial_documents.sql
\i db/migrations/0015_city_bank_transfers.sql
\i db/migrations/0016_city_invoice_reconciliation.sql
\i db/migrations/0017_city_website_leads.sql
\i db/migrations/0018_city_recurring_billing.sql
\i db/migrations/0019_city_gateway_settings.sql
\i db/migrations/0020_city_nexi_sandbox_receipts.sql
\i db/migrations/0021_city_nexi_sandbox_attempts.sql
\i db/migrations/0022_city_nexi_live_attempts.sql
\i db/migrations/0023_city_automation.sql
\i db/migrations/0024_city_costs.sql
\i db/migrations/0025_city_work.sql
\i db/migrations/0026_city_proposals.sql
\i db/migrations/0027_city_recoveries.sql
\i db/migrations/0028_city_work_order.sql
\i db/migrations/0029_city_project_agreements.sql
\i db/migrations/0030_city_team.sql
\i db/migrations/0031_city_mydata_sync.sql
\i db/migrations/0032_city_gemi.sql
\i db/migrations/0033_city_mydata_diagnostics.sql
\i db/migrations/0034_city_office.sql
\i db/migrations/0035_city_pending_installments.sql
\i db/migrations/0036_city_trade_name.sql
\i db/migrations/0037_city_live.sql
\i db/migrations/0038_city_manual_vat.sql
\i db/migrations/0039_city_lead_followups.sql
\i db/migrations/0040_city_record_deletions.sql
\i db/migrations/0041_city_agreement_vat_rate.sql
\i db/migrations/0042_city_task_deposit_deletions.sql
\i db/migrations/0043_city_push_templates.sql
\i db/migrations/0044_city_mydata_archive.sql
\i db/migrations/0045_city_agenda.sql
\i db/migrations/0046_city_messages.sql
\i db/migrations/0047_city_client_documents.sql
\i db/migrations/0048_city_calendar_income_push.sql
\i db/migrations/0049_city_client_bookings.sql

-- Regression: the production release preflight must check the actual
-- least-privilege column INSERT grants, never demand table-wide INSERT.
DO $$
BEGIN
 IF NOT (
   has_column_privilege('city_crm_runtime','city_crm.clients','organization_id','INSERT')
   AND has_column_privilege('city_crm_runtime','city_crm.clients','name','INSERT')
   AND has_column_privilege('city_crm_runtime','city_crm.clients','idempotency_key','INSERT')
   AND has_column_privilege('city_crm_runtime','city_crm.clients','deleted_at','UPDATE')
   AND has_column_privilege('city_crm_runtime','city_crm.leads','client_id','UPDATE')
   AND has_table_privilege('city_crm_runtime','city_crm.client_changes','INSERT')
 ) THEN RAISE EXCEPTION 'Missing R5 restricted grants'; END IF;
 IF has_table_privilege('city_crm_runtime','city_crm.clients','INSERT')
    OR has_table_privilege('city_crm_runtime','city_crm.clients','DELETE')
 THEN RAISE EXCEPTION 'Unexpected broad Client table grant'; END IF;
END $$;
\echo PASS: R5 release preflight respects restricted column grants

INSERT INTO city_crm.organizations (id,name) VALUES
 ('11111111-1111-4111-8111-111111111111','Alpha'),
 ('22222222-2222-4222-8222-222222222222','Beta');

INSERT INTO city_crm.members (organization_id,auth_user_id,role) VALUES
 ('11111111-1111-4111-8111-111111111111','alpha-sales','sales'),
 ('11111111-1111-4111-8111-111111111111','alpha-owner','owner'),
 ('11111111-1111-4111-8111-111111111111','alpha-viewer','viewer'),
 ('22222222-2222-4222-8222-222222222222','beta-sales','sales');

SET ROLE city_crm_runtime;

-- No GUC context => cannot see any rows.
DO $$
DECLARE n bigint;
BEGIN
 SELECT count(*) INTO n FROM city_crm.leads;
 IF n <> 0 THEN RAISE EXCEPTION 'No-context SELECT leaked % leads',n; END IF;
END $$;

BEGIN;
SELECT set_config('app.city_user_id','alpha-sales',true);
SELECT set_config('app.city_org_id','11111111-1111-4111-8111-111111111111',true);

INSERT INTO city_crm.leads
 (organization_id,company_name,idempotency_key)
VALUES ('11111111-1111-4111-8111-111111111111','Alpha Client','test-alpha-sales-0001');

DO $$
DECLARE n bigint;
BEGIN
 SELECT count(*) INTO n FROM city_crm.leads;
 IF n <> 1 THEN RAISE EXCEPTION 'Expected 1 Alpha lead, found %',n; END IF;
END $$;

-- Ensure attempts to put a Beta row in an Alpha transaction are blocked.
DO $$
BEGIN
 BEGIN
  INSERT INTO city_crm.leads
   (organization_id,company_name,idempotency_key)
  VALUES ('22222222-2222-4222-8222-222222222222','Breach','test-alpha-cross-0002');
  RAISE EXCEPTION 'Cross-org INSERT improperly succeeded';
 EXCEPTION WHEN insufficient_privilege THEN
  NULL; -- Expected RLS WITH CHECK rejection.
 END;
END $$;
COMMIT;

-- The tenant context must not survive the committed transaction.
DO $$
DECLARE n bigint;
BEGIN
 SELECT count(*) INTO n FROM city_crm.leads;
 IF n <> 0 THEN RAISE EXCEPTION 'Context leaked across transactions'; END IF;
END $$;

BEGIN;
SELECT set_config('app.city_user_id','alpha-viewer',true);
SELECT set_config('app.city_org_id','11111111-1111-4111-8111-111111111111',true);
DO $$
BEGIN
 BEGIN
  INSERT INTO city_crm.leads
    (organization_id,company_name,idempotency_key)
  VALUES ('11111111-1111-4111-8111-111111111111','Viewer blocked','test-viewer-denied-0003');
  RAISE EXCEPTION 'Viewer INSERT improperly succeeded';
 EXCEPTION WHEN insufficient_privilege THEN
  NULL;
 END;
END $$;
COMMIT;

-- Another organization cannot read Alpha's lead.
BEGIN;
SELECT set_config('app.city_user_id','beta-sales',true);
SELECT set_config('app.city_org_id','22222222-2222-4222-8222-222222222222',true);
DO $$
DECLARE n bigint;
BEGIN
 SELECT count(*) INTO n FROM city_crm.leads;
 IF n <> 0 THEN RAISE EXCEPTION 'Cross-org SELECT leaked % rows',n; END IF;
END $$;
COMMIT;
RESET ROLE;

-- A separate auth DB role must not access the CRM tables at all.
SET ROLE city_auth_runtime;
DO $$
BEGIN
 BEGIN
  PERFORM count(*) FROM city_crm.leads;
  RAISE EXCEPTION 'Auth role could SELECT CRM leads';
 EXCEPTION WHEN insufficient_privilege THEN
  NULL;
 END;
END $$;
RESET ROLE;

-- Release 2: status changes allowed only to writer members.
SET ROLE city_crm_runtime;
BEGIN;
SELECT set_config('app.city_user_id','alpha-sales',true);
SELECT set_config('app.city_org_id','11111111-1111-4111-8111-111111111111',true);

DO $$
DECLARE n bigint;
BEGIN
 UPDATE city_crm.leads SET status='booked',updated_at=now()
 WHERE company_name='Alpha Client' AND status='to_call';
 GET DIAGNOSTICS n = ROW_COUNT;
 IF n <> 1 THEN RAISE EXCEPTION 'Sales status update expected 1 row, got %',n; END IF;
END $$;

INSERT INTO city_crm.activities
 (organization_id,actor_user_id,kind,outcome,note,idempotency_key)
VALUES ('11111111-1111-4111-8111-111111111111',
        'alpha-sales','call','Booked','Test conversation','alpha-activity-0001');

DO $$
DECLARE n integer;
BEGIN
 SELECT count(*) INTO n FROM city_crm.activities
 WHERE outcome='Booked';
 IF n <> 1 THEN RAISE EXCEPTION 'Expected persistent activity, got %',n; END IF;
END $$;

-- Minimal column grant must still block edits to tenant ownership.
DO $$
BEGIN
 BEGIN
  UPDATE city_crm.leads SET organization_id='22222222-2222-4222-8222-222222222222'
  WHERE company_name='Alpha Client';
  RAISE EXCEPTION 'CRM role could edit Lead tenant ownership';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
END $$;
COMMIT;

-- Viewer cannot modify Leads or append activity, even if it sets
-- the same organization context directly.
BEGIN;
SELECT set_config('app.city_user_id','alpha-viewer',true);
SELECT set_config('app.city_org_id','11111111-1111-4111-8111-111111111111',true);
DO $$
DECLARE n integer;
BEGIN
 UPDATE city_crm.leads SET status='lost'
 WHERE company_name='Alpha Client';
 GET DIAGNOSTICS n = ROW_COUNT;
 IF n <> 0 THEN RAISE EXCEPTION 'Viewer updated a Lead'; END IF;
END $$;
DO $$
BEGIN
 BEGIN
  INSERT INTO city_crm.activities
    (organization_id,actor_user_id,kind,outcome,idempotency_key)
  VALUES ('11111111-1111-4111-8111-111111111111',
          'alpha-viewer','call','No','alpha-viewer-event-0001');
  RAISE EXCEPTION 'Viewer wrote activity';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
END $$;
COMMIT;

-- A second organization sees no Alpha activities and cannot modify
-- the Alpha Lead by supplying Alpha ID under its own tenant context.
BEGIN;
SELECT set_config('app.city_user_id','beta-sales',true);
SELECT set_config('app.city_org_id','22222222-2222-4222-8222-222222222222',true);
DO $$
DECLARE n integer;
BEGIN
 SELECT count(*) INTO n FROM city_crm.activities;
 IF n <> 0 THEN RAISE EXCEPTION 'Cross-org activity data leaked'; END IF;
 UPDATE city_crm.leads SET status='lost'
 WHERE company_name='Alpha Client';
 GET DIAGNOSTICS n = ROW_COUNT;
 IF n <> 0 THEN RAISE EXCEPTION 'Cross-org status update succeeded'; END IF;
END $$;
COMMIT;
RESET ROLE;

-- Auth DB role cannot read logs or acquire update privileges.
SET ROLE city_auth_runtime;
DO $$
BEGIN
 BEGIN
  PERFORM count(*) FROM city_crm.activities;
  RAISE EXCEPTION 'Auth DB role could SELECT activity log';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
END $$;
RESET ROLE;

\echo PASS: Lead status RBAC, Quick Log RLS, viewer and cross-organization restrictions

\echo PASS: restricted CRM role, organization RLS and viewer read-only enforcement

-- Release 3: manual activity can be edited, then soft-deleted with
-- immutable before/after audit rows. Status-change audits cannot be edited.
SET ROLE city_crm_runtime;
BEGIN;
SELECT set_config('app.city_user_id','alpha-sales',true);
SELECT set_config('app.city_org_id','11111111-1111-4111-8111-111111111111',true);

UPDATE city_crm.activities
 SET outcome='No',note='Updated after call',version=version+1,
     edited_at=now(),edited_by='alpha-sales'
 WHERE idempotency_key='alpha-activity-0001';

DO $$
DECLARE n integer;
BEGIN
 SELECT count(*) INTO n FROM city_crm.activities
 WHERE idempotency_key='alpha-activity-0001'
   AND outcome='No' AND version=2 AND edited_by='alpha-sales';
 IF n <> 1 THEN RAISE EXCEPTION 'Manual activity edit failed'; END IF;
END $$;

INSERT INTO city_crm.activity_changes
 (organization_id,activity_id,actor_user_id,action,request_payload,before_state,after_state,idempotency_key)
SELECT organization_id,id,'alpha-sales','edit',
 '{"version":1}'::jsonb,
 '{"outcome":"Booked"}'::jsonb,'{"outcome":"No"}'::jsonb,'alpha-change-edit-0001'
FROM city_crm.activities WHERE idempotency_key='alpha-activity-0001';

UPDATE city_crm.activities
 SET deleted_at=now(),deleted_by='alpha-sales',version=version+1
 WHERE idempotency_key='alpha-activity-0001' AND deleted_at IS NULL;

DO $$
DECLARE n integer;
BEGIN
 SELECT count(*) INTO n FROM city_crm.activities
 WHERE idempotency_key='alpha-activity-0001'
   AND deleted_at IS NOT NULL AND version=3;
 IF n <> 1 THEN RAISE EXCEPTION 'Soft deletion did not persist'; END IF;
END $$;

INSERT INTO city_crm.activity_changes
 (organization_id,activity_id,actor_user_id,action,request_payload,before_state,after_state,idempotency_key)
SELECT organization_id,id,'alpha-sales','delete',
 '{"version":2}'::jsonb,'{"deleted":false}'::jsonb,
 '{"deleted":true}'::jsonb,'alpha-change-delete-001'
FROM city_crm.activities WHERE idempotency_key='alpha-activity-0001';

DO $$
DECLARE n integer;
BEGIN
 SELECT count(*) INTO n FROM city_crm.activity_changes
 WHERE activity_id=(SELECT id FROM city_crm.activities WHERE idempotency_key='alpha-activity-0001');
 IF n <> 2 THEN RAISE EXCEPTION 'Expected 2 immutable change records, got %',n; END IF;
END $$;

-- Preserve separate live records to prove viewer and audit immutability.
INSERT INTO city_crm.activities
  (organization_id,actor_user_id,kind,outcome,note,idempotency_key)
VALUES
 ('11111111-1111-4111-8111-111111111111','alpha-sales','call','Booked','Active record','alpha-active-manual-001'),
 ('11111111-1111-4111-8111-111111111111','alpha-sales','status_change','booked','Status audit','alpha-immutable-status-001');

DO $$
DECLARE n bigint;
BEGIN
 UPDATE city_crm.activities SET note='Forbidden audit edit'
 WHERE idempotency_key='alpha-immutable-status-001';
 GET DIAGNOSTICS n = ROW_COUNT;
 IF n <> 0 THEN RAISE EXCEPTION 'Status-change audit was editable'; END IF;
END $$;

-- A deleted entry cannot be edited again (no matching UPDATE RLS policy).
DO $$
DECLARE n bigint;
BEGIN
 UPDATE city_crm.activities SET note='Forbidden after deletion'
 WHERE idempotency_key='alpha-activity-0001';
 GET DIAGNOSTICS n = ROW_COUNT;
 IF n <> 0 THEN RAISE EXCEPTION 'Edited soft-deleted activity'; END IF;
END $$;

-- Audit log changes cannot be overwritten/deleted.
DO $$
BEGIN
 IF has_table_privilege('city_crm_runtime','city_crm.activity_changes','UPDATE')
    OR has_table_privilege('city_crm_runtime','city_crm.activity_changes','DELETE')
    OR has_table_privilege('city_crm_runtime','city_crm.activities','DELETE')
 THEN RAISE EXCEPTION 'Unsafe physical DELETE or audit UPDATE/DELETE grant'; END IF;
END $$;
COMMIT;

-- Viewer is denied UPDATE on manual actions and INSERT on audit table.
BEGIN;
SELECT set_config('app.city_user_id','alpha-viewer',true);
SELECT set_config('app.city_org_id','11111111-1111-4111-8111-111111111111',true);
DO $$
DECLARE n bigint;
BEGIN
 UPDATE city_crm.activities SET note='Forbidden viewer edit'
 WHERE idempotency_key='alpha-active-manual-001';
 GET DIAGNOSTICS n = ROW_COUNT;
 IF n <> 0 THEN RAISE EXCEPTION 'Viewer edited manual activity'; END IF;
END $$;
DO $$
BEGIN
 BEGIN
  INSERT INTO city_crm.activity_changes
    (organization_id,activity_id,actor_user_id,action,request_payload,before_state,after_state,idempotency_key)
  SELECT organization_id,id,'alpha-viewer','edit','{}','{}','{}','viewer-change-0001'
  FROM city_crm.activities WHERE idempotency_key='alpha-activity-0001';
  RAISE EXCEPTION 'Viewer wrote immutable change audit';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
END $$;
COMMIT;

-- Cross-org members cannot see activity or edit/delete history.
BEGIN;
SELECT set_config('app.city_user_id','beta-sales',true);
SELECT set_config('app.city_org_id','22222222-2222-4222-8222-222222222222',true);
DO $$
DECLARE n bigint;
BEGIN
 SELECT count(*) INTO n FROM city_crm.activity_changes;
 IF n <> 0 THEN RAISE EXCEPTION 'Cross-org audit leakage'; END IF;
 UPDATE city_crm.activities SET note='Cross-org edit'
 WHERE idempotency_key='alpha-active-manual-001';
 GET DIAGNOSTICS n = ROW_COUNT;
 IF n <> 0 THEN RAISE EXCEPTION 'Cross-org activity edit succeeded'; END IF;
END $$;
COMMIT;
RESET ROLE;

SET ROLE city_auth_runtime;
DO $$
BEGIN
 BEGIN
  PERFORM count(*) FROM city_crm.activity_changes;
  RAISE EXCEPTION 'Auth DB role read activity change audit';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
END $$;
RESET ROLE;
\echo PASS: R3 editable manual activities, soft deletion, audit history and RLS

-- R4: edit live Lead details and logically delete without orphaning history.
SET ROLE city_crm_runtime;
BEGIN;
SELECT set_config('app.city_user_id','alpha-sales',true);
SELECT set_config('app.city_org_id','11111111-1111-4111-8111-111111111111',true);

INSERT INTO city_crm.leads (organization_id,company_name,idempotency_key)
VALUES ('11111111-1111-4111-8111-111111111111','Active R4','alpha-active-r4-0001');

UPDATE city_crm.leads
 SET company_name='Alpha Renamed',city='Athens',version=version+1,
     updated_at=now(),edited_at=now(),edited_by='alpha-sales'
 WHERE company_name='Alpha Client' AND deleted_at IS NULL;

DO $$
DECLARE n integer;
BEGIN
 SELECT count(*) INTO n FROM city_crm.leads WHERE company_name='Alpha Renamed'
   AND city='Athens' AND version=2 AND edited_by='alpha-sales';
 IF n <> 1 THEN RAISE EXCEPTION 'Lead edit did not persist'; END IF;
END $$;

INSERT INTO city_crm.lead_changes
 (organization_id,lead_id,actor_user_id,action,request_payload,before_state,after_state,idempotency_key)
SELECT organization_id,id,'alpha-sales','edit',
 '{"version":1}'::jsonb,'{"company_name":"Alpha Client"}'::jsonb,
 '{"company_name":"Alpha Renamed"}'::jsonb,'alpha-lead-edit-0001'
FROM city_crm.leads WHERE company_name='Alpha Renamed';

UPDATE city_crm.leads
 SET deleted_at=now(),deleted_by='alpha-sales',version=version+1,updated_at=now()
 WHERE company_name='Alpha Renamed' AND deleted_at IS NULL;

INSERT INTO city_crm.lead_changes
 (organization_id,lead_id,actor_user_id,action,request_payload,before_state,after_state,idempotency_key)
SELECT organization_id,id,'alpha-sales','delete',
 '{"version":2}'::jsonb,'{"deleted":false}'::jsonb,
 '{"deleted":true}'::jsonb,'alpha-lead-delete-0001'
FROM city_crm.leads WHERE company_name='Alpha Renamed';

DO $$
DECLARE n integer;
BEGIN
 SELECT count(*) INTO n FROM city_crm.lead_changes WHERE
   lead_id=(SELECT id FROM city_crm.leads WHERE company_name='Alpha Renamed');
 IF n <> 2 THEN RAISE EXCEPTION 'Expected 2 Lead audit entries'; END IF;
 SELECT count(*) INTO n FROM city_crm.leads WHERE company_name='Alpha Renamed'
   AND deleted_at IS NOT NULL AND version=3;
 IF n <> 1 THEN RAISE EXCEPTION 'Archived Lead not retained'; END IF;
 UPDATE city_crm.leads SET status='lost' WHERE company_name='Alpha Renamed';
 GET DIAGNOSTICS n = ROW_COUNT;
 IF n <> 0 THEN RAISE EXCEPTION 'Archived Lead status was editable'; END IF;
END $$;

DO $$
BEGIN
 IF has_table_privilege('city_crm_runtime','city_crm.leads','DELETE')
    OR has_table_privilege('city_crm_runtime','city_crm.lead_changes','DELETE')
    OR has_table_privilege('city_crm_runtime','city_crm.lead_changes','UPDATE')
 THEN RAISE EXCEPTION 'Unsafe Lead physical delete/audit grant'; END IF;
END $$;
COMMIT;

BEGIN;
SELECT set_config('app.city_user_id','alpha-viewer',true);
SELECT set_config('app.city_org_id','11111111-1111-4111-8111-111111111111',true);
DO $$
DECLARE n integer;
BEGIN
 UPDATE city_crm.leads SET company_name='Viewer Changed'
 WHERE company_name='Active R4';
 GET DIAGNOSTICS n = ROW_COUNT;
 IF n <> 0 THEN RAISE EXCEPTION 'Viewer edited live Lead details'; END IF;
END $$;
DO $$
BEGIN
 BEGIN
  INSERT INTO city_crm.lead_changes
   (organization_id,lead_id,actor_user_id,action,request_payload,before_state,after_state,idempotency_key)
  SELECT organization_id,id,'alpha-viewer','edit','{}','{}','{}','viewer-lead-audit-0001'
  FROM city_crm.leads WHERE company_name='Active R4';
  RAISE EXCEPTION 'Viewer inserted Lead audit';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
END $$;
COMMIT;

BEGIN;
SELECT set_config('app.city_user_id','beta-sales',true);
SELECT set_config('app.city_org_id','22222222-2222-4222-8222-222222222222',true);
DO $$
DECLARE n integer;
BEGIN
 SELECT count(*) INTO n FROM city_crm.lead_changes;
 IF n <> 0 THEN RAISE EXCEPTION 'Cross-org Lead audit leakage'; END IF;
 UPDATE city_crm.leads SET company_name='Cross Org'
 WHERE company_name='Active R4';
 GET DIAGNOSTICS n = ROW_COUNT;
 IF n <> 0 THEN RAISE EXCEPTION 'Cross-org Lead edit succeeded'; END IF;
END $$;
COMMIT;
RESET ROLE;

SET ROLE city_auth_runtime;
DO $$
BEGIN
 BEGIN
  PERFORM count(*) FROM city_crm.lead_changes;
  RAISE EXCEPTION 'Auth DB role read Lead audit';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
END $$;
RESET ROLE;
\echo PASS: R4 Lead detail edit, soft-delete, immutable audit, tenant/RBAC isolation

-- R5 Clients CRUD: real PostgreSQL grants, forced RLS, linked Leads,
-- soft-delete with immutable audit, viewer/cross-org restrictions.
SET ROLE city_crm_runtime;
BEGIN;
SELECT set_config('app.city_user_id','alpha-sales',true);
SELECT set_config('app.city_org_id','11111111-1111-4111-8111-111111111111',true);

INSERT INTO city_crm.clients (organization_id,name,email,phone,city,notes,idempotency_key)
VALUES ('11111111-1111-4111-8111-111111111111','Alpha Customer','alpha@example.invalid','2101234567','Athens','First customer','alpha-client-create-0001');

DO $$
DECLARE n bigint;
BEGIN
 SELECT count(*) INTO n FROM city_crm.clients
 WHERE name='Alpha Customer' AND version=1 AND deleted_at IS NULL;
 IF n <> 1 THEN RAISE EXCEPTION 'Client create failed'; END IF;
END $$;

INSERT INTO city_crm.client_changes
 (organization_id,client_id,actor_user_id,action,request_payload,before_state,after_state,idempotency_key)
SELECT organization_id,id,'alpha-sales','create','{"name":"Alpha Customer"}','{}',
 '{"name":"Alpha Customer"}','alpha-client-audit-create-001'
FROM city_crm.clients WHERE name='Alpha Customer';

UPDATE city_crm.clients SET name='Alpha Updated',phone='2100000000',
 version=version+1,updated_at=now(),edited_at=now(),edited_by='alpha-sales'
WHERE name='Alpha Customer';

-- Link an active Lead to this Client: no cross-tenant FK bypass.
UPDATE city_crm.leads
 SET client_id=(SELECT id FROM city_crm.clients WHERE name='Alpha Updated'),
     version=version+1,updated_at=now()
WHERE company_name='Active R4' AND client_id IS NULL AND deleted_at IS NULL;

DO $$
DECLARE n bigint;
BEGIN
 SELECT count(*) INTO n FROM city_crm.leads l JOIN city_crm.clients c
  ON l.organization_id=c.organization_id AND l.client_id=c.id
 WHERE l.company_name='Active R4' AND c.name='Alpha Updated';
 IF n <> 1 THEN RAISE EXCEPTION 'Client-Lead linking failed'; END IF;
END $$;

INSERT INTO city_crm.client_changes
 (organization_id,client_id,actor_user_id,action,request_payload,before_state,after_state,idempotency_key)
SELECT organization_id,id,'alpha-sales','link_lead','{"lead_id":"test"}','{}','{}',
 'alpha-client-audit-link-00001'
FROM city_crm.clients WHERE name='Alpha Updated';

UPDATE city_crm.clients SET deleted_at=now(),deleted_by='alpha-sales',
 version=version+1,updated_at=now() WHERE name='Alpha Updated';

DO $$
DECLARE n bigint;
BEGIN
 SELECT count(*) INTO n FROM city_crm.clients WHERE name='Alpha Updated'
 AND version=3 AND deleted_at IS NOT NULL AND deleted_by='alpha-sales';
 IF n <> 1 THEN RAISE EXCEPTION 'Client archive failed'; END IF;

 SELECT count(*) INTO n FROM city_crm.leads WHERE company_name='Active R4'
 AND client_id=(SELECT id FROM city_crm.clients WHERE name='Alpha Updated');
 IF n <> 1 THEN RAISE EXCEPTION 'Archiving Client unlinked its Lead'; END IF;

 UPDATE city_crm.clients SET name='Unsafe after archive' WHERE name='Alpha Updated';
 GET DIAGNOSTICS n = ROW_COUNT;
 IF n <> 0 THEN RAISE EXCEPTION 'Archived Client can be edited'; END IF;

 IF has_table_privilege('city_crm_runtime','city_crm.clients','DELETE')
    OR has_table_privilege('city_crm_runtime','city_crm.client_changes','DELETE')
    OR has_table_privilege('city_crm_runtime','city_crm.client_changes','UPDATE')
 THEN RAISE EXCEPTION 'Unsafe client physical delete / audit grant'; END IF;
END $$;
COMMIT;

-- Create another ACTIVE Client for authorization tests.
BEGIN;
SELECT set_config('app.city_user_id','alpha-sales',true);
SELECT set_config('app.city_org_id','11111111-1111-4111-8111-111111111111',true);
INSERT INTO city_crm.clients (organization_id,name,idempotency_key)
VALUES ('11111111-1111-4111-8111-111111111111','Visible Client','alpha-client-active-0002');
COMMIT;

BEGIN;
SELECT set_config('app.city_user_id','alpha-viewer',true);
SELECT set_config('app.city_org_id','11111111-1111-4111-8111-111111111111',true);
DO $$
DECLARE n bigint;
BEGIN
 UPDATE city_crm.clients SET name='Viewer overwrite' WHERE name='Visible Client';
 GET DIAGNOSTICS n = ROW_COUNT;
 IF n <> 0 THEN RAISE EXCEPTION 'Viewer edited Client'; END IF;
END $$;
DO $$
BEGIN
 BEGIN
  INSERT INTO city_crm.clients (organization_id,name,idempotency_key)
  VALUES ('11111111-1111-4111-8111-111111111111','Viewer breach','alpha-viewer-client-0001');
  RAISE EXCEPTION 'Viewer created Client';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
END $$;
COMMIT;

BEGIN;
SELECT set_config('app.city_user_id','beta-sales',true);
SELECT set_config('app.city_org_id','22222222-2222-4222-8222-222222222222',true);
DO $$
DECLARE n bigint;
BEGIN
 SELECT count(*) INTO n FROM city_crm.clients;
 IF n <> 0 THEN RAISE EXCEPTION 'Cross-org Client leaked'; END IF;
 SELECT count(*) INTO n FROM city_crm.client_changes;
 IF n <> 0 THEN RAISE EXCEPTION 'Cross-org Client audit leaked'; END IF;
 UPDATE city_crm.clients SET name='Foreign update' WHERE name='Visible Client';
 GET DIAGNOSTICS n = ROW_COUNT;
 IF n <> 0 THEN RAISE EXCEPTION 'Cross-org Client edit succeeded'; END IF;
END $$;
COMMIT;
RESET ROLE;

SET ROLE city_auth_runtime;
DO $$
BEGIN
 BEGIN
  PERFORM count(*) FROM city_crm.client_changes;
  RAISE EXCEPTION 'Auth DB role read Client change history';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
END $$;
RESET ROLE;
\echo PASS: R5 Clients CRUD, linked Leads, immutable audit, viewer and tenant isolation

-- R7: settings are readable/writable only to owner/admin in their tenant.
SET ROLE city_crm_runtime;
BEGIN;
SELECT set_config('app.city_user_id','alpha-owner',true);
SELECT set_config('app.city_org_id','11111111-1111-4111-8111-111111111111',true);
INSERT INTO city_crm.integration_credentials
  (organization_id,provider,encrypted_payload,updated_by)
VALUES ('11111111-1111-4111-8111-111111111111','mydata',repeat('x',80),'alpha-owner');
INSERT INTO city_crm.integration_credential_events
  (organization_id,provider,actor_user_id,event_type)
VALUES ('11111111-1111-4111-8111-111111111111','mydata','alpha-owner','configured');
DO $$
DECLARE n bigint;
BEGIN
 SELECT count(*) INTO n FROM city_crm.integration_credentials;
 IF n <> 1 THEN RAISE EXCEPTION 'Owner could not read encrypted integration setting'; END IF;
 UPDATE city_crm.integration_credentials
   SET encrypted_payload=repeat('y',80),updated_at=now(),updated_by='alpha-owner'
 WHERE provider='mydata';
 GET DIAGNOSTICS n=ROW_COUNT;
 IF n <> 1 THEN RAISE EXCEPTION 'Owner could not rotate integration credential'; END IF;
 IF has_table_privilege('city_crm_runtime','city_crm.integration_credentials','DELETE')
    OR has_table_privilege('city_crm_runtime','city_crm.integration_credential_events','DELETE')
    OR has_table_privilege('city_crm_runtime','city_crm.integration_credential_events','UPDATE')
 THEN RAISE EXCEPTION 'Unexpected settings delete or event mutation privilege'; END IF;
END $$;
COMMIT;

BEGIN;
SELECT set_config('app.city_user_id','alpha-sales',true);
SELECT set_config('app.city_org_id','11111111-1111-4111-8111-111111111111',true);
DO $$
DECLARE n bigint;
BEGIN
 SELECT count(*) INTO n FROM city_crm.integration_credentials;
 IF n <> 0 THEN RAISE EXCEPTION 'Sales read encrypted myDATA settings'; END IF;
 SELECT count(*) INTO n FROM city_crm.integration_credential_events;
 IF n <> 0 THEN RAISE EXCEPTION 'Sales read settings audit'; END IF;
 UPDATE city_crm.integration_credentials
  SET encrypted_payload=repeat('z',80),updated_by='alpha-sales'
 WHERE provider='mydata';
 GET DIAGNOSTICS n=ROW_COUNT;
 IF n <> 0 THEN RAISE EXCEPTION 'Sales changed myDATA settings'; END IF;
END $$;
DO $$
BEGIN
 BEGIN
   INSERT INTO city_crm.integration_credentials
    (organization_id,provider,encrypted_payload,updated_by)
   VALUES ('11111111-1111-4111-8111-111111111111','mydata',repeat('s',80),'alpha-sales');
   RAISE EXCEPTION 'Sales inserted myDATA secret';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
END $$;
COMMIT;

BEGIN;
SELECT set_config('app.city_user_id','beta-sales',true);
SELECT set_config('app.city_org_id','22222222-2222-4222-8222-222222222222',true);
DO $$
DECLARE n bigint;
BEGIN
 SELECT count(*) INTO n FROM city_crm.integration_credentials;
 IF n <> 0 THEN RAISE EXCEPTION 'Cross-org secret leaked'; END IF;
 SELECT count(*) INTO n FROM city_crm.integration_credential_events;
 IF n <> 0 THEN RAISE EXCEPTION 'Cross-org settings audit leaked'; END IF;
END $$;
COMMIT;
RESET ROLE;

SET ROLE city_auth_runtime;
DO $$
BEGIN
 BEGIN
  PERFORM count(*) FROM city_crm.integration_credentials;
  RAISE EXCEPTION 'Auth DB role read myDATA secrets';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
END $$;
RESET ROLE;
\echo PASS: R7 encrypted settings RLS, owner-only access, sales denial, tenant isolation

SET ROLE city_crm_runtime;
BEGIN;
SELECT set_config('app.city_user_id','alpha-owner',true);
SELECT set_config('app.city_org_id','11111111-1111-4111-8111-111111111111',true);
INSERT INTO city_crm.clients (organization_id,name,idempotency_key)
VALUES ('11111111-1111-4111-8111-111111111111','Billing fixture A','test-billing-client-a'),
       ('11111111-1111-4111-8111-111111111111','Billing fixture B','test-billing-client-b');
INSERT INTO city_crm.client_billing_profiles
 (organization_id,client_id,timologio_customer_code,vat_country,vat_number,created_by)
SELECT organization_id,id,'sample-1','GR','012340000','alpha-owner'
FROM city_crm.clients WHERE idempotency_key='test-billing-client-a';
DO $$
BEGIN
 IF (SELECT count(*) FROM city_crm.client_billing_profiles WHERE vat_number='012340000') <> 1
 THEN RAISE EXCEPTION 'Owner could not read the imported billing profile'; END IF;
 BEGIN
  INSERT INTO city_crm.client_billing_profiles
   (organization_id,client_id,timologio_customer_code,vat_country,vat_number,created_by)
  SELECT organization_id,id,'sample-2','GR','012340000','alpha-owner'
  FROM city_crm.clients WHERE idempotency_key='test-billing-client-b';
  RAISE EXCEPTION 'Duplicate tax identity was accepted';
 EXCEPTION WHEN unique_violation THEN NULL;
 END;
 IF has_table_privilege('city_crm_runtime','city_crm.client_billing_profiles','UPDATE')
 OR has_table_privilege('city_crm_runtime','city_crm.client_billing_profiles','DELETE')
 THEN RAISE EXCEPTION 'Unexpected billing profile mutation grants'; END IF;
END $$;
COMMIT;

BEGIN;
SELECT set_config('app.city_user_id','alpha-sales',true);
SELECT set_config('app.city_org_id','11111111-1111-4111-8111-111111111111',true);
DO $$
BEGIN
 IF EXISTS (SELECT 1 FROM city_crm.client_billing_profiles)
 THEN RAISE EXCEPTION 'Sales read billing profiles'; END IF;
 BEGIN
  INSERT INTO city_crm.client_billing_profiles
   (organization_id,client_id,timologio_customer_code,created_by)
  SELECT organization_id,id,'sales-attempt','alpha-sales'
  FROM city_crm.clients WHERE idempotency_key='test-billing-client-b';
  RAISE EXCEPTION 'Sales inserted a billing profile';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
END $$;
COMMIT;

BEGIN;
SELECT set_config('app.city_user_id','beta-sales',true);
SELECT set_config('app.city_org_id','22222222-2222-4222-8222-222222222222',true);
DO $$
BEGIN
 IF EXISTS (SELECT 1 FROM city_crm.client_billing_profiles)
 THEN RAISE EXCEPTION 'Cross-organization billing data leaked'; END IF;
END $$;
COMMIT;
RESET ROLE;
\echo PASS: Timologio identity deduplication and billing profile access

SET ROLE city_crm_runtime;
BEGIN;
SELECT set_config('app.city_user_id','alpha-owner',true);
SELECT set_config('app.city_org_id','11111111-1111-4111-8111-111111111111',true);
INSERT INTO city_crm.client_vat_checks (organization_id,provider,subject_key,request_id)
VALUES ('11111111-1111-4111-8111-111111111111','vies',repeat('a',64),'e420ed02-c7e8-4903-8b2d-2ff162c49548');
DO $$
DECLARE reserved uuid;
BEGIN
 INSERT INTO city_crm.client_vat_checks (organization_id,provider,subject_key,request_id)
 VALUES ('11111111-1111-4111-8111-111111111111','vies',repeat('a',64),'b1a337d6-cc77-4642-90fb-ef22131d782a')
 ON CONFLICT (organization_id,provider,subject_key) DO UPDATE
 SET request_id=EXCLUDED.request_id,requested_at=EXCLUDED.requested_at,result=NULL
 WHERE client_vat_checks.requested_at <= now() - interval '24 hours'
 RETURNING request_id INTO reserved;
 IF reserved IS NOT NULL THEN RAISE EXCEPTION 'Duplicate same-day VAT lookup was reserved'; END IF;
 UPDATE city_crm.client_vat_checks SET result='{"status":"valid"}'
 WHERE request_id='e420ed02-c7e8-4903-8b2d-2ff162c49548';
 IF NOT EXISTS (SELECT 1 FROM city_crm.client_vat_checks WHERE result->>'status'='valid')
 THEN RAISE EXCEPTION 'Owner could not record the VAT lookup'; END IF;
END $$;
COMMIT;

BEGIN;
SELECT set_config('app.city_user_id','alpha-sales',true);
SELECT set_config('app.city_org_id','11111111-1111-4111-8111-111111111111',true);
DO $$
BEGIN
 IF EXISTS (SELECT 1 FROM city_crm.client_vat_checks)
 THEN RAISE EXCEPTION 'Sales read VAT lookup results'; END IF;
 BEGIN
  INSERT INTO city_crm.client_vat_checks (organization_id,provider,subject_key,request_id)
  VALUES ('11111111-1111-4111-8111-111111111111','gemi',repeat('b',64),'b1a337d6-cc77-4642-90fb-ef22131d782a');
  RAISE EXCEPTION 'Sales reserved a VAT lookup';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
END $$;
COMMIT;
RESET ROLE;
\echo PASS: VAT lookup reservation, refresh prevention and role isolation

SET ROLE city_crm_runtime;
BEGIN;
SELECT set_config('app.city_user_id','alpha-owner',true);
SELECT set_config('app.city_org_id','11111111-1111-4111-8111-111111111111',true);
INSERT INTO city_crm.client_billing_profiles
 (organization_id,client_id,vat_country,vat_number,billing_address,created_by,registry_source,registry_data)
SELECT organization_id,id,'GR','091230000','Fixture address','alpha-owner','gemi','{"registration":"001234567890"}'
FROM city_crm.clients WHERE idempotency_key='test-billing-client-b';
DO $$
BEGIN
 UPDATE city_crm.client_billing_profiles
 SET registry_data='{"registration":"001234567890","name":"Fixture"}'
 WHERE vat_number='091230000' AND timologio_customer_code IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'Registry import without a timologio code did not persist'; END IF;
END $$;
COMMIT;
RESET ROLE;
\echo PASS: registry import can enrich an organization client without minting a timologio code

SET ROLE city_crm_runtime;
BEGIN;
SELECT set_config('app.city_user_id','alpha-owner',true);
SELECT set_config('app.city_org_id','11111111-1111-4111-8111-111111111111',true);
INSERT INTO city_crm.invoice_receipts (organization_id,id,client_id,invoice_mark,amount_cents,received_on,created_by)
SELECT organization_id,'b5078bd1-c4a9-425b-aaaa-0a0a4d8c9981',id,'10001',5000,'2026-12-01','alpha-owner'
FROM city_crm.clients WHERE idempotency_key='test-billing-client-b';
DO $$
BEGIN
 IF (SELECT count(*) FROM city_crm.invoice_receipts)<>1 THEN RAISE EXCEPTION 'Missing receipt'; END IF;
 BEGIN
  UPDATE city_crm.invoice_receipts SET amount_cents=1;
  RAISE EXCEPTION 'Receipt amount was edited';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
 BEGIN
  DELETE FROM city_crm.invoice_receipts;
  RAISE EXCEPTION 'Receipt was deleted';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
END $$;
COMMIT;

BEGIN;
SELECT set_config('app.city_user_id','alpha-sales',true);
SELECT set_config('app.city_org_id','11111111-1111-4111-8111-111111111111',true);
DO $$
BEGIN
 IF EXISTS (SELECT 1 FROM city_crm.invoice_receipts) THEN RAISE EXCEPTION 'Receipt data exposed to sales'; END IF;
 UPDATE city_crm.invoice_receipts SET voided_at=now(),voided_by='alpha-sales';
 IF FOUND THEN RAISE EXCEPTION 'Sales voided a receipt'; END IF;
END $$;
COMMIT;

BEGIN;
SELECT set_config('app.city_user_id','alpha-owner',true);
SELECT set_config('app.city_org_id','11111111-1111-4111-8111-111111111111',true);
DO $$
BEGIN
 UPDATE city_crm.invoice_receipts SET voided_at=now(),voided_by='alpha-owner';
 IF NOT FOUND THEN RAISE EXCEPTION 'Owner could not void receipt'; END IF;
 UPDATE city_crm.invoice_receipts SET voided_at=NULL,voided_by=NULL;
 IF FOUND THEN RAISE EXCEPTION 'Voided receipt was reopened'; END IF;
 IF NOT EXISTS (SELECT 1 FROM city_crm.invoice_receipts WHERE amount_cents=5000 AND voided_by='alpha-owner')
 THEN RAISE EXCEPTION 'Receipt audit data is missing'; END IF;
END $$;
COMMIT;
RESET ROLE;
\echo PASS: invoice receipt immutability, admin access and void history

SET ROLE city_crm_runtime;
BEGIN;
SELECT set_config('app.city_user_id','alpha-owner',true);
SELECT set_config('app.city_org_id','11111111-1111-4111-8111-111111111111',true);
INSERT INTO city_crm.invoice_receipts (organization_id,id,client_id,invoice_mark,amount_cents,received_on,created_by,batch_id)
SELECT organization_id,'b5078bd1-c4a9-425b-aaaa-0a0a4d8c9982',id,'10002',3500,'2026-12-01','alpha-owner',
 'b5078bd1-c4a9-425b-aaaa-0a0a4d8c9980'
FROM city_crm.clients WHERE idempotency_key='test-billing-client-b';
DO $$
BEGIN
 BEGIN
  INSERT INTO city_crm.invoice_receipts (organization_id,id,client_id,invoice_mark,amount_cents,received_on,created_by,batch_id)
  SELECT organization_id,'b5078bd1-c4a9-425b-aaaa-0a0a4d8c9983',client_id,invoice_mark,amount_cents,received_on,created_by,batch_id
  FROM city_crm.invoice_receipts WHERE invoice_mark='10002';
  RAISE EXCEPTION 'Duplicate batch allocation accepted';
 EXCEPTION WHEN unique_violation THEN NULL;
 END;
 BEGIN
  UPDATE city_crm.invoice_receipts SET batch_id=NULL WHERE invoice_mark='10002';
  RAISE EXCEPTION 'Receipt group was changed';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
END $$;
COMMIT;
RESET ROLE;
\echo PASS: grouped allocations are unique and retain their batch identity

-- New financial records use CRM membership and immutable money fields.
SET ROLE city_crm_runtime;
BEGIN;
SELECT set_config('app.city_user_id','alpha-owner',true);
SELECT set_config('app.city_org_id','11111111-1111-4111-8111-111111111111',true);
INSERT INTO city_crm.financial_agreements (organization_id,client_id,title,category,description,offer_reference,agreed_on,
  notes,currency,net_cents,vat_cents,total_cents,vat_included,draft_plan)
SELECT organization_id,id,'Test agreement','','','','2026-12-07','','EUR',10000,2400,12400,false,'[]'
FROM city_crm.clients WHERE idempotency_key='test-billing-client-b';
DO $$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM city_crm.financial_agreements WHERE title='Test agreement')
 THEN RAISE EXCEPTION 'Owner could not create and read a financial agreement'; END IF;
 IF has_column_privilege('city_crm_runtime','city_crm.financial_payments','amount_cents','UPDATE')
   OR has_column_privilege('city_crm_runtime','city_crm.financial_documents','snapshot','UPDATE')
   OR has_table_privilege('city_crm_runtime','city_crm.financial_changes','DELETE')
 THEN RAISE EXCEPTION 'Financial history is mutable'; END IF;
END $$;
COMMIT;
BEGIN;
SELECT set_config('app.city_user_id','alpha-sales',true);
SELECT set_config('app.city_org_id','11111111-1111-4111-8111-111111111111',true);
DO $$
BEGIN
 IF EXISTS (SELECT 1 FROM city_crm.financial_agreements)
 THEN RAISE EXCEPTION 'Sales role saw a privileged financial agreement'; END IF;
 BEGIN
   INSERT INTO city_crm.financial_agreements (organization_id,client_id,title,category,description,offer_reference,agreed_on,
     notes,currency,net_cents,vat_cents,total_cents,vat_included,draft_plan)
   SELECT organization_id,id,'Unauthorized agreement','','','','2026-12-07','','EUR',100,0,100,true,'[]'
   FROM city_crm.clients WHERE idempotency_key='test-billing-client-b';
   RAISE EXCEPTION 'Sales role created a financial agreement';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
END $$;
COMMIT;
RESET ROLE;
\echo PASS: financial isolation and immutable payment, document and audit history

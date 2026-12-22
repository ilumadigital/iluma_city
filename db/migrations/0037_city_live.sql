BEGIN;
SET LOCAL lock_timeout='5s';

-- LISTEN receives only committed changes. No identifiers of people, amounts or row contents.
CREATE FUNCTION city_crm.live_change() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 PERFORM pg_notify('city_live',coalesce(NEW.organization_id,OLD.organization_id)::text||':'||TG_ARGV[0]);
 RETURN NULL;
END $$;
DO $$
DECLARE t text; topic text;
BEGIN
 FOR topic,t IN SELECT k,unnest(string_to_array(v,',')) FROM (VALUES
 ('leads','leads,website_lead_submissions,activities'),
 ('clients','clients,client_billing_profiles'),
 ('work','work_items,meeting_cards,work_profiles'),
 ('team','members,team_notices,team_invitations,notice_reads'),
 ('proposals','proposals'),
 ('agreements','financial_agreements,financial_receivables,project_agreements,financial_payment_requests,financial_public_links,collection_holds'),
 ('payments','financial_payments,financial_allocations,financial_invoice_allocations,nexi_live_attempts'),
 ('bank','financial_bank_submissions'),
 ('documents','financial_documents,financial_email_queue'),
 ('subscriptions','financial_subscriptions,financial_billing_cycles'),
 ('costs','financial_costs'),
 ('office','office_events'),
 ('receipts','invoice_receipts'),
 ('mydata','mydata_snapshot'),
 ('schedule','mydata_schedule'),
 ('settings','integration_credentials,financial_document_settings,office_settings,financial_bank_accounts,automation_events')
 ) x(k,v) LOOP
 EXECUTE format('CREATE TRIGGER city_live AFTER INSERT OR UPDATE OR DELETE ON city_crm.%I FOR EACH ROW EXECUTE FUNCTION city_crm.live_change(%L)',t,topic);
 END LOOP;
END $$;

-- Registry access for the sales flow is opt-in per transaction. No access to other API providers.
CREATE FUNCTION city_crm.registry_sales(org uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT org::text=current_setting('app.city_org_id',true) AND current_setting('app.city_registry',true)='on'
 AND EXISTS (SELECT 1 FROM city_crm.members m WHERE m.organization_id=org AND m.auth_user_id=current_setting('app.city_user_id',true) AND m.role='sales')
$$;
CREATE POLICY sales_checks ON city_crm.client_vat_checks USING(city_crm.registry_sales(organization_id));
CREATE POLICY sales_gemi ON city_crm.integration_credentials FOR SELECT USING(provider='gemi' AND city_crm.registry_sales(organization_id));
CREATE POLICY sales_quota ON city_crm.gemi_rate_limit USING(city_crm.registry_sales(nullif(current_setting('app.city_org_id',true),'')::uuid));
CREATE POLICY sales_billing_lookup ON city_crm.client_billing_profiles FOR SELECT USING(city_crm.registry_sales(organization_id));
CREATE POLICY sales_billing_create ON city_crm.client_billing_profiles FOR INSERT WITH CHECK(
 city_crm.registry_sales(organization_id) AND created_by=current_setting('app.city_user_id',true)
 AND registry_source IS NOT NULL AND timologio_customer_code IS NULL);

CREATE TABLE city_crm.calendar_connection(
 organization_id uuid PRIMARY KEY REFERENCES city_crm.organizations(id),
 encrypted text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE city_crm.calendar_connection ENABLE ROW LEVEL SECURITY;
ALTER TABLE city_crm.calendar_connection FORCE ROW LEVEL SECURITY;
CREATE POLICY calendar_reader ON city_crm.calendar_connection FOR SELECT USING(
 organization_id::text=current_setting('app.city_org_id',true) AND EXISTS(
 SELECT 1 FROM city_crm.members m WHERE m.organization_id=calendar_connection.organization_id
 AND m.auth_user_id=current_setting('app.city_user_id',true) AND m.role IN ('owner','admin','sales')));
CREATE POLICY calendar_admin ON city_crm.calendar_connection USING(
 organization_id::text=current_setting('app.city_org_id',true) AND EXISTS(
 SELECT 1 FROM city_crm.members m WHERE m.organization_id=calendar_connection.organization_id
 AND m.auth_user_id=current_setting('app.city_user_id',true) AND m.role IN ('owner','admin')));
GRANT SELECT,INSERT,UPDATE ON city_crm.calendar_connection TO city_crm_runtime;
CREATE TRIGGER city_live AFTER INSERT OR UPDATE ON city_crm.calendar_connection FOR EACH ROW EXECUTE FUNCTION city_crm.live_change('settings');

CREATE TABLE city_crm.push_devices(
 organization_id uuid NOT NULL, recipient text NOT NULL, device text NOT NULL CHECK(length(device)=64),
 secret text, activated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,recipient,device),
 FOREIGN KEY(organization_id,recipient) REFERENCES city_crm.members(organization_id,auth_user_id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX push_one_recipient ON city_crm.push_devices(device) WHERE secret IS NOT NULL;
CREATE TABLE city_crm.push_delivery(
 organization_id uuid NOT NULL, recipient text NOT NULL, device text NOT NULL,
 event_key text NOT NULL, attempts integer NOT NULL DEFAULT 1,
 retry_at timestamptz, PRIMARY KEY(organization_id,recipient,device,event_key),
 FOREIGN KEY(organization_id,recipient,device) REFERENCES city_crm.push_devices ON DELETE CASCADE
);
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['push_devices','push_delivery'] LOOP
 EXECUTE format('ALTER TABLE city_crm.%I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('ALTER TABLE city_crm.%I FORCE ROW LEVEL SECURITY',t);
 EXECUTE format('CREATE POLICY push_self ON city_crm.%I USING(
 organization_id::text=current_setting(''app.city_org_id'',true) AND recipient=current_setting(''app.city_user_id'',true)
 AND EXISTS(SELECT 1 FROM city_crm.members m WHERE m.organization_id=%I.organization_id AND m.auth_user_id=recipient))',t,t);
 EXECUTE format('GRANT SELECT,INSERT,UPDATE ON city_crm.%I TO city_crm_runtime',t);
 END LOOP;
END $$;
CREATE POLICY worker_devices ON city_crm.push_devices FOR SELECT USING(
 organization_id::text=current_setting('app.city_org_id',true) AND current_setting('app.city_push_worker',true)='on'
 AND EXISTS(SELECT 1 FROM city_crm.members m WHERE m.organization_id=push_devices.organization_id
 AND m.auth_user_id=current_setting('app.city_user_id',true) AND m.role IN ('owner','admin','finance')));
CREATE INDEX push_lead_time ON city_crm.leads(organization_id,created_at) WHERE deleted_at IS NULL;
CREATE INDEX push_payment_time ON city_crm.financial_payments(organization_id,created_at);
CREATE INDEX push_deposit_time ON city_crm.financial_bank_submissions(organization_id,created_at);
CREATE INDEX push_receipt_time ON city_crm.invoice_receipts(organization_id,created_at);
CREATE TABLE city_crm.recent_transmissions(
 organization_id uuid PRIMARY KEY REFERENCES city_crm.organizations(id),
 credentials_at timestamptz NOT NULL, captured_at timestamptz NOT NULL, dates jsonb NOT NULL
);
ALTER TABLE city_crm.recent_transmissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE city_crm.recent_transmissions FORCE ROW LEVEL SECURITY;
CREATE POLICY recent_admin ON city_crm.recent_transmissions USING(
 organization_id::text=current_setting('app.city_org_id',true) AND EXISTS(
 SELECT 1 FROM city_crm.members m WHERE m.organization_id=recent_transmissions.organization_id
 AND m.auth_user_id=current_setting('app.city_user_id',true) AND m.role IN ('owner','admin')));
GRANT SELECT,INSERT,UPDATE ON city_crm.recent_transmissions TO city_crm_runtime;
CREATE TRIGGER city_live AFTER INSERT OR UPDATE ON city_crm.recent_transmissions FOR EACH ROW EXECUTE FUNCTION city_crm.live_change('invoices');
COMMIT;

BEGIN;
SET LOCAL lock_timeout='5s';

-- Append-only deletion log. Keep original rows and accounting references intact.
CREATE TABLE city_crm.record_deletions (
 organization_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('proposal','agreement','subscription','renewal')),
 target uuid NOT NULL,
 client_id uuid NOT NULL,
 title text NOT NULL,
 reason text NOT NULL CHECK(reason ~ '[^[:space:]]' AND length(reason)<=500),
 actor text NOT NULL DEFAULT current_setting('app.city_user_id'),
 deleted_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,kind,target),
 FOREIGN KEY (organization_id,client_id) REFERENCES city_crm.clients(organization_id,id)
);
ALTER TABLE city_crm.record_deletions ENABLE ROW LEVEL SECURITY;
ALTER TABLE city_crm.record_deletions FORCE ROW LEVEL SECURITY;
CREATE POLICY finance_only ON city_crm.record_deletions USING (
 organization_id::text=current_setting('app.city_org_id',true) AND EXISTS (
 SELECT 1 FROM city_crm.members m WHERE m.organization_id=record_deletions.organization_id
 AND m.auth_user_id=current_setting('app.city_user_id',true) AND m.role IN ('owner','admin','finance')));
GRANT SELECT,INSERT(organization_id,kind,target,client_id,title,reason) ON city_crm.record_deletions TO city_crm_runtime;

-- One filter for lists, deep links, public URLs, dashboards, workers, and counters.
CREATE POLICY visible_offer ON city_crm.proposals AS RESTRICTIVE FOR SELECT USING (
 NOT EXISTS(SELECT 1 FROM city_crm.record_deletions d WHERE d.organization_id=proposals.organization_id
 AND d.target=proposals.id AND d.kind='proposal'));
CREATE POLICY visible_agreement ON city_crm.financial_agreements AS RESTRICTIVE FOR SELECT USING (
 NOT EXISTS(SELECT 1 FROM city_crm.record_deletions d WHERE d.organization_id=financial_agreements.organization_id
 AND d.target=financial_agreements.id AND d.kind='agreement'));
CREATE POLICY visible_installment ON city_crm.financial_receivables AS RESTRICTIVE FOR SELECT USING (
 NOT EXISTS(SELECT 1 FROM city_crm.record_deletions d WHERE d.organization_id=financial_receivables.organization_id
 AND d.target=financial_receivables.agreement_id AND d.kind='agreement'));
CREATE POLICY visible_service ON city_crm.financial_subscriptions AS RESTRICTIVE FOR SELECT USING (
 NOT EXISTS(SELECT 1 FROM city_crm.record_deletions d WHERE d.organization_id=financial_subscriptions.organization_id
 AND d.target=financial_subscriptions.id AND d.kind IN ('subscription','renewal')));

CREATE TRIGGER removed_offer AFTER INSERT ON city_crm.record_deletions FOR EACH ROW
 WHEN (NEW.kind='proposal') EXECUTE FUNCTION city_crm.live_change('proposals');
CREATE TRIGGER removed_agreement AFTER INSERT ON city_crm.record_deletions FOR EACH ROW
 WHEN (NEW.kind='agreement') EXECUTE FUNCTION city_crm.live_change('agreements');
CREATE TRIGGER removed_service AFTER INSERT ON city_crm.record_deletions FOR EACH ROW
 WHEN (NEW.kind IN ('subscription','renewal')) EXECUTE FUNCTION city_crm.live_change('subscriptions');
COMMIT;

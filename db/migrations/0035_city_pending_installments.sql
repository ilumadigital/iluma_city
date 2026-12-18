BEGIN;
SET LOCAL lock_timeout='5s';
CREATE POLICY pending_edit ON city_crm.financial_receivables FOR UPDATE USING (
 organization_id::text=current_setting('app.city_org_id',true)
 AND EXISTS (SELECT 1 FROM city_crm.members m WHERE m.organization_id=financial_receivables.organization_id
 AND m.auth_user_id=current_setting('app.city_user_id',true) AND m.role IN ('owner','admin','finance'))
 AND NOT EXISTS (SELECT 1 FROM city_crm.financial_payment_requests q WHERE q.organization_id=financial_receivables.organization_id AND q.receivable_id=financial_receivables.id)
 AND NOT EXISTS (SELECT 1 FROM city_crm.financial_allocations x WHERE x.organization_id=financial_receivables.organization_id AND x.receivable_id=financial_receivables.id)
);
GRANT UPDATE(label,due_on,description,amount_cents,activate_on) ON city_crm.financial_receivables TO city_crm_runtime;
COMMIT;

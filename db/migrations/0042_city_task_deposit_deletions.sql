BEGIN;
SET LOCAL lock_timeout='5s';

-- Keep the source transactions and proofs. Only an explicit, audited removal
-- hides a submission. A payment must also have its own ledger reversal.
ALTER TABLE city_crm.record_deletions DROP CONSTRAINT record_deletions_kind_check;
ALTER TABLE city_crm.record_deletions ADD CONSTRAINT record_deletions_kind_check
  CHECK(kind IN ('proposal','agreement','subscription','renewal','deposit','payment','invoice_task'));
CREATE POLICY visible_deposit ON city_crm.financial_bank_submissions AS RESTRICTIVE FOR SELECT USING (
  NOT EXISTS (SELECT 1 FROM city_crm.record_deletions d
    WHERE d.organization_id=financial_bank_submissions.organization_id
      AND d.kind='deposit' AND d.target=financial_bank_submissions.id));
CREATE TRIGGER removed_deposit AFTER INSERT ON city_crm.record_deletions FOR EACH ROW
  WHEN (NEW.kind='deposit') EXECUTE FUNCTION city_crm.live_change('bank');

-- Personal and team To Dos can exist without a client. Use the same visibility
-- for active work, the archive, calendar, search, badges and assigned items.
CREATE TABLE city_crm.todo_deletions (
  organization_id uuid NOT NULL,
  target uuid NOT NULL,
  reason text NOT NULL CHECK(reason ~ '[^[:space:]]' AND length(reason)<=500),
  actor text NOT NULL DEFAULT current_setting('app.city_user_id'),
  deleted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id,target),
  FOREIGN KEY (organization_id,target) REFERENCES city_crm.work_items(organization_id,id)
);
ALTER TABLE city_crm.todo_deletions ENABLE ROW LEVEL SECURITY;
ALTER TABLE city_crm.todo_deletions FORCE ROW LEVEL SECURITY;
CREATE POLICY todo_removal_read ON city_crm.todo_deletions FOR SELECT USING (
  organization_id::text=current_setting('app.city_org_id',true) AND EXISTS (
    SELECT 1 FROM city_crm.members m WHERE m.organization_id=todo_deletions.organization_id
    AND m.auth_user_id=current_setting('app.city_user_id',true)));
CREATE POLICY todo_removal_write ON city_crm.todo_deletions FOR INSERT WITH CHECK (
  organization_id::text=current_setting('app.city_org_id',true) AND EXISTS (
    SELECT 1 FROM city_crm.members m WHERE m.organization_id=todo_deletions.organization_id
    AND m.auth_user_id=current_setting('app.city_user_id',true)
    AND m.role IN ('owner','admin','sales','operations','finance')));
-- Check the source row before insertion, outside the two SELECT policies.
CREATE FUNCTION city_crm.check_removed_todo() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM city_crm.work_items w WHERE w.organization_id=NEW.organization_id
    AND w.id=NEW.target AND w.kind='to-do' AND w.archived) THEN
    RAISE EXCEPTION 'Missing archived task' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER check_removed_todo BEFORE INSERT ON city_crm.todo_deletions
  FOR EACH ROW EXECUTE FUNCTION city_crm.check_removed_todo();
GRANT SELECT, INSERT(organization_id,target,reason) ON city_crm.todo_deletions TO city_crm_runtime;
CREATE POLICY visible_todo ON city_crm.work_items AS RESTRICTIVE FOR SELECT USING (
  kind<>'to-do' OR NOT EXISTS (SELECT 1 FROM city_crm.todo_deletions d
    WHERE d.organization_id=work_items.organization_id AND d.target=work_items.id));
CREATE TRIGGER removed_todo AFTER INSERT ON city_crm.todo_deletions FOR EACH ROW
  EXECUTE FUNCTION city_crm.live_change('work');
COMMIT;

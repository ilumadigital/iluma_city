BEGIN;
SET LOCAL lock_timeout='5s';
-- Store only bounded categories within the existing schedule and its tenant policies.
ALTER TABLE city_crm.mydata_schedule
  ADD COLUMN last_issue text CHECK (last_issue IN (
    'cursor_repeat','page_limit','deadline','page_error','unreadable','conflict','document_limit',
    'credentials','credentials_changed','access','rate_limit','upstream','network','response','read_error'
  )),
  ADD COLUMN issue_source text CHECK (issue_source IN ('transmitted','received'));
COMMIT;

BEGIN;
SET LOCAL lock_timeout='5s';

-- A new myDATA credential revision must not orphan previously uploaded documents.
CREATE TABLE city_crm.invoice_pdfs (
  organization_id uuid NOT NULL REFERENCES city_crm.organizations(id),
  issuer text NOT NULL CHECK(issuer ~ '^[0-9]{9}$'),
  mark text NOT NULL CHECK(mark ~ '^[0-9]{1,20}$'),
  version uuid NOT NULL DEFAULT gen_random_uuid(),
  filename text NOT NULL CHECK(length(filename) BETWEEN 5 AND 240),
  content bytea NOT NULL CHECK(octet_length(content) BETWEEN 8 AND 4194304),
  actor text NOT NULL DEFAULT current_setting('app.city_user_id'),
  changed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(organization_id,issuer,mark)
);
CREATE TABLE city_crm.document_deliveries (
  organization_id uuid NOT NULL REFERENCES city_crm.organizations(id),
  id uuid NOT NULL,
  actor text NOT NULL DEFAULT current_setting('app.city_user_id'),
  target text NOT NULL,
  revision text NOT NULL,
  recipient text NOT NULL,
  sent_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(organization_id,id)
);
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['invoice_pdfs','document_deliveries'] LOOP
  EXECUTE format('ALTER TABLE city_crm.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE city_crm.%I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format($policy$CREATE POLICY documents_admin ON city_crm.%I USING(
    organization_id::text=current_setting('app.city_org_id',true) AND EXISTS(
    SELECT 1 FROM city_crm.members m WHERE m.organization_id=%I.organization_id
    AND m.auth_user_id=current_setting('app.city_user_id',true) AND m.role IN ('owner','admin')))$policy$,t,t);
  EXECUTE format('GRANT SELECT,INSERT ON city_crm.%I TO city_crm_runtime',t);
 END LOOP;
END $$;
GRANT UPDATE (content,filename,version,actor,changed_at) ON city_crm.invoice_pdfs TO city_crm_runtime;
CREATE TRIGGER city_live AFTER INSERT OR UPDATE ON city_crm.invoice_pdfs
 FOR EACH ROW EXECUTE FUNCTION city_crm.live_change('mydata');
COMMIT;

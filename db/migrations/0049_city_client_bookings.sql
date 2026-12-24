BEGIN;
SET LOCAL lock_timeout='5s';

-- A client may have no lead. Reserve a booking without creating a synthetic lead
-- or holding a transaction open during Google Calendar requests.
CREATE TABLE city_crm.client_bookings (
  organization_id uuid NOT NULL,
  client_id uuid NOT NULL,
  lease uuid NOT NULL,
  expires timestamptz NOT NULL,
  PRIMARY KEY (organization_id,client_id),
  FOREIGN KEY (organization_id,client_id) REFERENCES city_crm.clients(organization_id,id)
);
ALTER TABLE city_crm.client_bookings ENABLE ROW LEVEL SECURITY;
ALTER TABLE city_crm.client_bookings FORCE ROW LEVEL SECURITY;
CREATE POLICY booking_sales ON city_crm.client_bookings USING (
  organization_id::text=current_setting('app.city_org_id',true) AND EXISTS (
    SELECT 1 FROM city_crm.members m WHERE m.organization_id=client_bookings.organization_id
      AND m.auth_user_id=current_setting('app.city_user_id',true) AND m.role IN ('owner','admin','sales')
  )
);
GRANT SELECT, INSERT, UPDATE(lease,expires) ON city_crm.client_bookings TO city_crm_runtime;
COMMIT;

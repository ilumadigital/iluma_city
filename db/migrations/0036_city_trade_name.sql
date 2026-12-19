BEGIN;
SET LOCAL lock_timeout='5s';
-- Fail instead of silently migrating only the tenant visible to a restricted role.
SET LOCAL row_security=off;
ALTER TABLE city_crm.clients ADD COLUMN trade_name text;
GRANT INSERT(trade_name), UPDATE(trade_name) ON city_crm.clients TO city_crm_runtime;

WITH identities AS (
  SELECT c.organization_id,c.id,c.name,
    regexp_split_to_array(c.name,'[|][|]|//') AS parts,
    nullif(trim(b.registry_data->>'title'),'') AS registered
  FROM city_crm.clients c LEFT JOIN city_crm.client_billing_profiles b
    ON b.organization_id=c.organization_id AND b.client_id=c.id
)
UPDATE city_crm.clients c SET name=trim(i.parts[1]),
  trade_name=coalesce(i.registered,nullif(trim(array_to_string(i.parts[2:], ' · ')),'')),
  version=c.version+1,updated_at=now()
FROM identities i WHERE c.organization_id=i.organization_id AND c.id=i.id
  AND trim(i.parts[1])<>'' AND (cardinality(i.parts)>1 OR i.registered IS NOT NULL);
COMMIT;

# Critical finding — PostgreSQL privilege separation (26 Nov 2026)

The live CITY database role `city_user` returned `rolsuper=true`, `rolbypassrls=true`.
This role can bypass row-level security, including FORCE RLS. It must NOT
be used by the CITY CRM backend.

## Existing assets to preserve
- 6 public Better Auth-like tables, owned by city_user according to prior output.
- Existing CITY DB and private preview.
- Existing Finance/BackStage/Keycloak infrastructure.
- Do not directly revoke role flags, drop the role, or run DDL on production.

## Remediation design
1. Identify which services, migrations and bootstraps currently use `city_user`.
2. Take encrypted and verified off-host CITY DB backup and restore in isolation.
3. Establish two separate non-superuser, NOBYPASSRLS runtime roles:
   `city_auth_runtime` and `city_crm_runtime`.
4. Permit auth runtime to read/write ONLY the verified authentication tables
   according to the deployed Better Auth version, with NO DDL rights.
5. Permit CRM runtime only the schema and table privileges declared in
   `db/migrations/0002_city_crm_foundation.sql`, with NO DDL rights.
6. Use a separate privileged migration/owner role only for controlled DDL;
   never use it as the app's DB credentials.
7. Configure separate private environment variables:
   `CITY_AUTH_DATABASE_URL`, `CITY_CRM_DATABASE_URL`.
8. Run migrations ONLY in the restored staging database, then run role/RLS tests.
9. Feature gate stays OFF until verified schema compatibility and production rollout.

## Defense-in-depth in PR #11
- CRM tenant transaction checks `current_user` against pg_roles, refusing
  superuser/BYPASSRLS roles with an HTTP 503 surfaced through the API.
- Auth handler and CRM getSession paths also verify auth DB runtime restrictions.
- SQL migration aborts if the proposed two runtime roles are missing/elevated.
- The SQL mutation has not been executed on the Hetzner database.

## Read-only SQL for next host assessment
Share only output; do not share .env, tokens, passwords or dumps.

```sql
SELECT current_database() AS database_name,
       pg_get_userbyid(datdba) AS database_owner
FROM pg_database WHERE datname=current_database();

SELECT schemaname, tablename, tableowner
FROM pg_tables WHERE schemaname='public' ORDER BY tablename;

SELECT usename, application_name, count(*) AS connections
FROM pg_stat_activity WHERE datname=current_database()
GROUP BY usename, application_name ORDER BY usename, application_name;
```

**Warning:** Passing this SQL assessment does not authorize enabling the feature.
CI typecheck/build is not RLS integration testing; require tenant isolation E2E tests.

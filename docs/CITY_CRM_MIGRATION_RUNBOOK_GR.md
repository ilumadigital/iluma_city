# ILUMA CITY — Controlled CRM schema migration runbook (27 Nov 2026)

## Verified from the Hetzner DB operator
- `iluma_city` backup encrypted, matching off-host hash and successful isolated PostgreSQL 16 restore;
- 6 existing auth tables, 1 user, 1 account, 6 sessions, 1 twoFactor, 3 rateLimit;
- `city_auth_runtime` and `city_crm_runtime` are NOLOGIN, non-superuser, NOBYPASSRLS permission groups;
- `city_auth_app` and `city_crm_app` are independently password-protected LOGIN roles and can connect;
- `city_auth_app` can SELECT public.user; `city_crm_app` cannot;
- the historical `city_user` owner remains SUPERUSER/BYPASSRLS and MUST NOT be used for runtime;
- only the new CITY database schema is in scope. NEVER edit Finance, Keycloak or BackStage.

## Gate 1 — preflight on live, READ ONLY

```bash
docker exec -i iluma-city-private-db-1 sh -lc '
exec psql -X -v ON_ERROR_STOP=1 -U "${POSTGRES_USER:-postgres}" -d "${POSTGRES_DB:-postgres}" -P pager=off
' <<'SQL'
SELECT current_database() = 'iluma_city' AS correct_database,
       to_regnamespace('city_crm') IS NULL AS crm_schema_absent;
SELECT rolname, rolcanlogin, rolsuper, rolbypassrls
FROM pg_roles WHERE rolname IN
('city_user','city_auth_runtime','city_crm_runtime','city_auth_app','city_crm_app')
ORDER BY rolname;
SELECT member.rolname AS login_role, parent.rolname AS permissions_from
FROM pg_auth_members m
JOIN pg_roles parent ON parent.oid=m.roleid
JOIN pg_roles member ON member.oid=m.member
WHERE member.rolname IN ('city_auth_app','city_crm_app')
ORDER BY member.rolname;
SQL
```

Expected: correct_database=t, crm_schema_absent=t;
the two runtime permission groups NOLOGIN with both privilege flags false;
the two *_app roles LOGIN with both privilege flags false;
exact group memberships (`city_auth_app`→`city_auth_runtime`,
`city_crm_app`→`city_crm_runtime`). Any difference: STOP.

## Gate 2 — review exact SQL

Use the private GitHub PR #11 branch file:
`db/migrations/0002_city_crm_foundation.sql`.
Download with an already authenticated GitHub browser/git client and securely
copy it to the server. **Never** paste a GitHub PAT/secret into a shell command
or fetch from an untrusted URL. Review the local file and hash before applying.
Migration writes ONLY to new `city_crm` schema and grants narrow permissions
to the NOLOGIN group `city_crm_runtime`; existing `public` auth tables untouched.

## Gate 3 — once checked and approved, apply migration ONCE

Only after a fresh private backup, role preflight and change approval:

```bash
set -Eeuo pipefail
SQL_FILE=/root/city_migrations/0002_city_crm_foundation.sql
test -s "$SQL_FILE"
test "$(docker exec iluma-city-private-db-1 sh -lc 'psql -X -At -U "${POSTGRES_USER:-postgres}" -d "${POSTGRES_DB:-postgres}" -c "SELECT current_database()"')" = iluma_city
docker exec -i iluma-city-private-db-1 sh -lc 'exec psql -X -v ON_ERROR_STOP=1 -U "${POSTGRES_USER:-postgres}" -d "${POSTGRES_DB:-postgres}"' < "$SQL_FILE"
```

The SQL file includes BEGIN/COMMIT and raises on existing schema.
Do NOT apply it twice; do not use `--single-transaction` inside it.

## Gate 4 — postflight READ ONLY

```sql
SELECT schemaname, tablename, rowsecurity
FROM pg_tables WHERE schemaname='city_crm' ORDER BY tablename;
SELECT has_schema_privilege('city_crm_app','city_crm','USAGE') AS crm_schema_access,
       has_table_privilege('city_crm_app','city_crm.leads','INSERT') AS crm_can_insert_lead,
       has_table_privilege('city_auth_app','city_crm.leads','SELECT') AS auth_cannot_read_lead;
```

Expected CRM tables 5, all rowsecurity=t, CRM access=t, auth access=f.
The alias auth_cannot_read_lead above holds FALSE when isolation succeeds.
Do not enable `CITY_CRM_ENABLED` or modify app environment until authenticated
session/2FA compatibility and full browser-to-DB tests pass.

## Changes intentionally NOT in this migration
- No authentication schema migrations or session resets.
- No creation of new users or organizations.
- No public app deployment or changes to reverse proxy.
- No Finance/BackStage integrations.

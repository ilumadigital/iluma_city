# ILUMA CITY — DB readiness after role inventory (2026-11-27)

## Verified facts from VPS read-only output
- Database: `iluma_city`; database owner: `city_user`.
- `city_user`: LOGIN, SUPERUSER, BYPASSRLS, CREATEDB, CREATEROLE.
- `city_auth_runtime` and `city_crm_runtime` DO NOT EXIST.
- One observed database connection was the diagnostic `psql` itself.
- This snapshot is not evidence that no intermittent connections ever occur.
- CITY web app is in preview mode and App→DB network port 5432 is reachable.
- Existing authentication-style tables must not be modified in this phase.

## Next step: private, permission-restricted logical backup
Run locally as root on the VPS. Output file contains sensitive auth-related data;
never upload or paste it into chat or GitHub.

```bash
set -Eeuo pipefail
umask 077
BACKUP_DIR=/root/iluma-city-db-backups
install -d -m 0700 "$BACKUP_DIR"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
BACKUP="$BACKUP_DIR/iluma_city_$STAMP.dump"
if ! docker exec iluma-city-private-db-1 sh -lc \
  'exec pg_dump -U "${POSTGRES_USER:-postgres}" -d "${POSTGRES_DB:-postgres}" --format=custom --no-owner --no-acl' > "$BACKUP"; then
  rm -f -- "$BACKUP"
  echo 'Backup failed; partial file removed'; exit 1
fi
test -s "$BACKUP"
docker exec -i iluma-city-private-db-1 pg_restore --list < "$BACKUP" >/dev/null
printf 'Backup archive created and TOC parsed; path is private\n'
stat -c 'Bytes: %s' "$BACKUP"
sha256sum "$BACKUP"
```

The archive-table-of-contents check **does not prove that the database can be restored**.
Require an encrypted off-host copy, separately preserved role/owner bootstrap
information, and a full isolated restoration test (including auth table structure)
before any CREATE ROLE / GRANT / migration on the live CITY database.

## Next operational stage (NOT executed yet)
1. Verify encrypted off-host backup and isolated restore.
2. Create separate **non-superuser, NOBYPASSRLS** runtime identities with unique
   credentials managed outside GitHub/chat; do not alter existing city_user.
3. Verify the original Better Auth framework/plugin schema and secret retention plan.
4. Test grants and RLS with the exact runtime DB identities.
5. Apply migration only after passing gates, with explicit DBA rollback plan.
6. Enable feature flag only after authentication and tenant authorization E2E tests.

Do not share dump files, passwords, JWTs, session tokens, backup encryption keys,
raw .env, or `pg_stat_activity.query` content.

# ILUMA CITY — Finance/Keycloak Dependency Audit Results

**Date:** 2026-11-18 (server timestamp 15:03 UTC).  
**Source:** user-supplied terminal output from `01_finance_dependency_audit_readonly.sh`. This is **not** a server connection and no backup has yet been run.

## Confirmed deployment

- Docker Compose project `iluma-finance`: `finance-postgres`, `keycloak-postgres`, `keycloak`, `finance-backend`, `finance-frontend`.
- Compose network: `finance-network` (real Docker name `iluma-finance_finance-network`).
- Named volumes (real Docker names, include Compose project prefix):
  - `iluma-finance_iluma_finance_pgdata` -> PostgreSQL 16 data directory at `/var/lib/postgresql/data`.
  - `iluma-finance_keycloak_postgres_data` -> Keycloak PostgreSQL 16 data directory at `/var/lib/postgresql/data`.
- `keycloak` also bind-mounts `/opt/iluma-finance/keycloak/themes`.
- Finance frontend/backend containers have no declared persistent mounts in this snapshot.
- Finance source directory: `/opt/iluma-finance`, Git revision `efc71f1`.
- `/opt/iluma-finance/backups`: **4.0 KiB**, essentially empty.
- `/opt/iluma-finance-legacy-backup`: **103 MB** but unverified; must not assume it is recoverable.

## Authentication dependency is confirmed

Finance backend has environment **key names** such as `KEYCLOAK_SERVER_URL`, `KEYCLOAK_ISSUER`, `KEYCLOAK_REALM`, `KEYCLOAK_CLIENT_ID`, `AUTH_DOMAIN`, `DATABASE_URL` and administrative Keycloak settings; values intentionally not collected.

Finance backend source references Keycloak in `app/api/deps_auth.py`, `app/core/security.py`, `app/services/keycloak_admin_service.py`, `app/services/workspace_member_service.py`, onboarding logic and others. Frontend references it in `src/auth/keycloak.js`, `src/auth/AuthProvider.jsx` and `src/api/apiClient.js`.

**Therefore Keycloak is not disposable while Finance is active.** The output does not establish whether any OTHER applications also use Keycloak. That must be checked before retirement.

## Memory: more nuanced than swap usage alone

Earlier `free -h` showed **575 MiB available**, and roughly **1 GiB allocated swap**. The latest `vmstat 1 5` showed almost no swap-in/swap-out after the first historical sample, and memory-pressure `some`/`full` averages (10/60/300 seconds) were all `0.00`. This is reassuring for that short sample but not proof that the host has sufficient reserve for an additional production application.

Do not stop Finance/Keycloak to make room before the restore gates have passed.

## Backup recovery acceptance gates

1. Inventory exact database size and names, source/config directory sizes, image IDs, all volumes and cross-service auth dependencies. Use `scripts/02_backup_inventory_readonly.sh`.
2. Capture Finance and Keycloak databases using **consistent PostgreSQL logical exports** (and required roles/globals), not by copying live PostgreSQL data directories as the only backup.
3. Capture source (including local revisions), `docker-compose.yml`, Dockerfiles, pinned images or `docker save` archives, Keycloak theme files, Nginx configuration, deploy scripts, necessary uploaded files and other dependencies.
4. Capture environment values and credentials **ONLY into a restricted and encrypted secret archive**. Never paste them into chat or commit them to GitHub.
5. Store backup **outside the Hetzner server**, verify checksums and test reconstitution in an isolated clean host / Compose project with non-conflicting networking/ports.
6. Perform functional test of login (Keycloak included), Finance data/reporting and representative operations after restore. Record exact versions and commands.
7. At cutover, take a **final** consistent export after writes to Finance have been frozen; reconcile and record last successful migration.
8. Only then, and with explicit approval, retire Finance/Keycloak. No `docker compose down -v`, no `docker system prune --volumes`, and no database-volume deletion.

**Not completed yet:** any backup, offsite copy, restore or Finance migration. `city.iluma.gr` remains a target, not a live deployment.

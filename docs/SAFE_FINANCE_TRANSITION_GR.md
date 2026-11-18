# ILUMA CITY — Safe Finance Preservation / Migration

**Current state** (user-provided snapshot): Hetzner CPX22; Debian 13; ~3.7 GiB RAM / 403 MiB available, ~965 MiB swap used; Nginx; Finance frontend/backend and PostgreSQL 16 containers; Keycloak with own PostgreSQL; other production services.

## Invariants
- Do not stop, delete, restart, prune or modify Finance, Keycloak or other services during Phase 0.
- Never run `docker compose down -v`, `docker system prune --volumes` or delete volumes.
- Never post raw `.env`, SQL dumps, SSH keys, secrets or unredacted `docker inspect` in chat/GitHub.
- Any backup archive contains sensitive client data and credentials; keep it encrypted, access restricted and independently off-host.

## Gate A — Inventory
1. Run `scripts/00_preflight_readonly.sh` as an administrative user (no writes).
2. Review source directory, Compose services, image tags and SHAs, bind mounts and named volumes.
3. Confirm whether Finance relies on Keycloak, including OIDC redirects, users, realms and clients.
4. Identify external storage/API dependencies, cron jobs, file uploads and target domains.
5. Identify additional host processes consuming RAM; review firewall exposure of public MongoDB bindings.

## Gate B — Backup (only after inventory)
1. Validate source code, app images/build dependencies, exact Compose files and secrets inventory (secrets stored securely and separately).
2. Capture PostgreSQL 16 `pg_dump -Fc` backups, globals/roles, any attachments/volumes, and relevant Nginx config.
3. Take encrypted off-host copies and create manifest+checksums.
4. Restore to isolated test environment with no production DNS and safe external integrations.
5. Verify login, data integrity, key finance records, and ability to rebuild/restart the exact legacy app.

## Gate C — Migration
1. Build ILUMA CITY beside the legacy Finance, initially local-only (no public DNS).
2. Define explicit mapping Finance tables → CITY ledger; verify totals and sample records.
3. Freeze writes to Finance briefly and take final consistent export; migrate and reconcile.
4. Cut `city.iluma.gr` to CITY; leave Finance files, images and database retained until accepted rollback window.
5. Decommission Finance/Keycloak only after dependency audit and restore proof, and keep encrypted archive indefinitely per retention policy.

## Return later to Finance
- Same server: restored legacy stack on separate ports/hostname and isolated volumes, assuming available memory and CPU.
- New server: recreate Docker + Nginx environment, load archived images, provision Postgres 16, restore dumps+volumes+secrets, and test in isolation.

**Important:** A checksum proves file integrity, **not** recoverability. Production cutover is blocked until a full restoration drill succeeds.
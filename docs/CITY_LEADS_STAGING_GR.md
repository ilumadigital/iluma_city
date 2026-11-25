# ILUMA CITY — Persistent Leads staging rollout (draft PR #7)

**Not public production.** No DNS/Nginx changes, no Finance/BackStage changes. Current CITY app and identity provider remain on Hetzner, accessible via SSH tunnel. The new branch is based on the existing draft auth PR #6.

## What changes
- `db/0002_city_leads.sql`: additive PostgreSQL schema for `city_organizations`, memberships, leads and audit.
- Existing Better Auth admin becomes owner of the `iluma` organization; same email/password/TOTP and database (no repeated setup).
- `/api/city/leads`: tenant-scoped GET, POST and PATCH with explicit membership, 2FA-enrolled session, owner/admin-only writes, server-bound org scope, same-Origin writes, parameterized queries, audit trail and version check.
- `/leads`: real persistent list, create and status changes. **All other CRM modules still use fictional sample fixtures**.

## Controlled private staging rollout

After CI typecheck/build is green and code reviewed, on **GIANNIS-WS**:

```bash
cd ~/iluma-city-dev
git fetch origin
git switch -c feat/city-leads-persistence --track origin/feat/city-leads-persistence
bash scripts/city-hetzner-private-update-push.sh
```

The push script archives **only committed** Git files (no local .env, recovery codes or package-lock drift), builds two Docker images on GIANNIS-WS, transfers both images to Hetzner, then runs the server updater. This updater requires typing **CITY-LEADS-DEPLOY** before any database or running-app change.

The server updater checks that only the existing isolated CITY app/DB are healthy, requires RAM/disk headroom, creates a root-only compressed `pg_dump` with SHA-256 verification, applies additive SQL migration, registers existing `admin@iluma.gr` as org owner, changes only the CITY image tag in root-only .env, and recreates only the CITY application container. Previous app Docker image remains available. If the new app fails health checks, the script attempts to restore the previous app image; added SQL tables remain.

**Limitation:** this new local pg_dump is NOT yet an off-host encrypted backup. Before using actual customer data, encrypt an independent backup, copy it off Hetzner, restore in a disposable database and test authentication, 2FA and leads retention.

## Staging manual acceptance
Keep the existing SSH tunnel:
```bash
ssh -N -L 127.0.0.1:3006:127.0.0.1:3006 root@46.225.189.28
```
Go to `http://127.0.0.1:3006/login`. Log in with the **same admin and TOTP** (no new admin). Visit `/leads`. Enter one **fictional test lead**, refresh page, change status and refresh again. Check records persist through browser logout/login. `/quick-log` and `/board` remain previews, and are not yet connected to real Leads.

For security QA before accepting actual customer records:
- Without login, GET `/api/city/leads` returns HTTP 401.
- Valid session lacking CITY org membership gets 403; non-admin/member lacking write role gets 403.
- POST/PATCH from a foreign or absent Origin gets 403.
- Invalid input returns 400 and optimistic stale-version PATCH returns 409.
- Back up and restore isolated CITY Postgres successfully and verify container memory, disk and no public ports.

**Do not run** `docker compose down -v`, `docker volume prune` or `docker image prune` during CITY release. The BackStage, Finance and Keycloak stacks are separate.

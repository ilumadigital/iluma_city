# ILUMA CITY — Private staging on Hetzner (never public)

**Status:** Draft; stage-only. No Keycloak, Finance migration or BackStage integration. Do not point public DNS or Nginx to this app before CRUD authorization tests and explicit release approval.

## Operator flow: build on GIANNIS-WS, install on existing Hetzner

The only production-facing preflight performs *no changes* to existing Docker services, Nginx, firewall, or DNS. A **separate** Compose project uses PostgreSQL `iluma_city` on a named volume, two locally built CITY images, and app port **127.0.0.1:3006**.

1. On GIANNIS-WS, with Docker already configured:

```bash
cd ~/iluma-city-dev
git pull --ff-only
bash scripts/city-hetzner-private-push.sh
```

The push script builds both images on GIANNIS-WS, sends them to Hetzner with SSH/SCP, checks the remote hostname, existing Docker, images, free RAM ≥1.5 GB, disk ≥5 GB, and unused TCP 3006, creates root-only random secrets and starts **only** isolated CITY PostgreSQL. It never changes running BackStage, Finance or Keycloak. If any check fails, **STOP**; do not bypass it or free RAM by stopping unrelated containers. The image transfer consumes disk space but never starts an existing-service container.

2. When PostgreSQL is healthy, in a **Hetzner root SSH terminal** run:

```bash
cd /opt/iluma-city-private
docker compose --env-file .env -f compose.city-hetzner-private.yaml --profile setup run --rm tools npm run auth:migrate
```

Choose **Yes** after checking it targets the newly created **CITY** DB, not any Finance DB.

3. Create the initial CITY administrator **inside the server-side isolated database**; no password arguments or pasted secrets:

```bash
read -r -p "CITY admin email: " CITY_ADMIN_EMAIL
docker compose --env-file .env -f compose.city-hetzner-private.yaml --profile setup run --rm tools npm run auth:create-admin -- --email "$CITY_ADMIN_EMAIL" --name "ILUMA CITY Admin"
unset CITY_ADMIN_EMAIL
```

4. Start only the new CITY app and inspect its state:

```bash
docker compose --env-file .env -f compose.city-hetzner-private.yaml up -d app
docker compose --env-file .env -f compose.city-hetzner-private.yaml ps
curl -IsS --max-time 10 http://127.0.0.1:3006/login | head -n 1
```

5. On **GIANNIS-WS** open an SSH tunnel in a separate terminal (keep it open):

```bash
ssh -N -L 127.0.0.1:3006:127.0.0.1:3006 root@46.225.189.28
```

Browse **http://127.0.0.1:3006/login**, sign in with newly created CITY admin, use /security to activate TOTP, confirm six-digit code and save recovery codes offline. All application business modules are **fictional preview fixtures** and cannot persist CRM changes. Authenticate end-to-end before adding real APIs.

## Operational safety
- `BETTER_AUTH_URL` is **http://127.0.0.1:3006** for **SSH-tunnel-only** browser origin; public HTTPS would require changing origin, explicit security review and separate deployment.
- Production secrets live at **/opt/iluma-city-private/.env**, root-owned mode 0600. Never display, paste, commit, log or transfer them. Never run `docker compose config` without `--quiet`, because it can reveal resolved secrets.
- Private PostgreSQL is never published to any host port; only the CITY app is mapped to localhost. The Compose project has a dedicated volume `iluma-city-private_city_pg_data`. Do not use `down -v` or prune volumes.
- Memory limits: app 768 MiB, PostgreSQL 384 MiB, ephemeral tools 512 MiB. The preflight refuses to start the DB when RAM/disk headroom is inadequate. Watch for OOM and busy host conditions before starting app.
- Safe stop retaining persistent data:

```bash
cd /opt/iluma-city-private
docker compose --env-file .env -f compose.city-hetzner-private.yaml stop app db
```

- Restart: `docker compose --env-file .env -f compose.city-hetzner-private.yaml up -d db app`.
- This setup does **not** configure backups yet. Before entering real customer data, implement encrypted independent CITY PostgreSQL backups with restore tests, server-side per-organization access rules, CRUD validation, and operational monitoring.
- For test-only local GIANNIS-WS credentials/database made earlier, keep separate; staging has new secret and its own first admin.

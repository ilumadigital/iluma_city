# ILUMA CITY · Initial Repository (Phase 0 / UI Foundation)

**Destination:** `city.iluma.gr` — not yet live.

**Purpose:** Original ILUMA visual shell for the 12 Advon-inspired business modules **excluding Chats**. The customer communication system remains **BackStage**. All preview fixtures are fictional.

## What works now
- Next.js App Router frontend with 12 navigable modules.
- Original black-and-white UI with responsive layout and dark-mode toggle.
- UI-only drag/drop Board, session-only Quick Log counts, session-only To Do completion.
- Read-only server inventory script and starter schema draft.

## Not built yet
- Authentication and real database connection, durable CRUD, migrations, multi-user collaboration, PDF reporting, integrations, complete workflow parity, deployment to Hetzner.
- Do **not** deploy publicly, as the preview has no authentication.

## Local development
```bash
npm install
npm run dev
# http://localhost:3000
```

## Private preview only (Docker)
```bash
docker compose -f compose.preview.yaml up --build -d
# Tunnel with SSH if on a server; endpoint binds to 127.0.0.1:3006
```

## Safety-first next action on existing Hetzner
Upload ONLY `scripts/00_preflight_readonly.sh` and run:
```bash
bash 00_preflight_readonly.sh > finance-preflight.txt 2>&1
```
Review/redact the output before sharing. This script does not change services.

## Documentation
- `docs/PHASE_0_FEATURE_MATRIX_GR.md` – feature parity definition and acceptance criteria.
- `docs/SAFE_FINANCE_TRANSITION_GR.md` – preservation, testing, migration, rollback.
- `docs/DEPLOYMENT_GATES_GR.md` – safety gates to public deployment.
- `db/0001_city_core.sql` – draft database schema. **Never execute on existing Finance DB.**

## Infrastructure plan
- Existing Debian 13 Hetzner host, existing Nginx, isolated `/opt/iluma-city` Compose project, PostgreSQL (DB hosting decision gated by RAM audit), role-based auth.
- The previous `ILUMA CORE` Recovery Kit concerns **legacy Finance** and should not be executed without dependency review. This starter is named `ILUMA CITY` exclusively.

## License / source
The UI/code here is original; the third-party Advon app serves as a functional reference, not a repository to copy from.
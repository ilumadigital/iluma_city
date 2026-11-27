# ILUMA CITY · CRM Foundation + Independent Auth/2FA

**Destination:** `city.iluma.gr` — not yet live.

**Purpose:** Original ILUMA visual shell for the 12 Advon-inspired business modules **excluding Chats**. The customer communication system remains **BackStage**. All preview fixtures are fictional.

## What works now
- Next.js App Router frontend with 12 navigable modules.
- Original black-and-white UI with responsive layout and dark-mode toggle.
- UI-only drag/drop Board, session-only Quick Log counts, session-only To Do completion.
- Read-only server inventory script and starter schema draft.

## New auth/2FA foundation (branch: `feat/city-auth-totp`)
- Separate CITY credentials, Better Auth + PostgreSQL, closed signup, login, 2FA TOTP enrollment/verification and recovery codes, authentication gates.
- UI session guard plus one example authenticated server API. The CITY app does **not** use Keycloak.
- **Not yet live or verified end-to-end against a CITY PostgreSQL.** See `docs/CITY_AUTH_2FA_GR.md` for local setup.

## Not built yet
- Durable CRM CRUD and per-organization server authorization, full user management/invitations, authentication integration tests against a real CITY DB, reporting/integrations and public deployment.
- Do **not** deploy publicly until these prerequisites are done.

## Local development
```bash
npm install
npm run dev
# http://127.0.0.1:3000
```
Auth requires a separately configured CITY DB and secret; without them it **fails closed**. Refer to `docs/CITY_AUTH_2FA_GR.md` before attempting login.

## Legacy private UI preview only (Docker; not the full auth stack)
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
- `docs/SAFE_FINANCE_TRANSITION_GR.md` – preservation, testing, independent retirement and rollback (CITY is not a Finance data migration).
- `docs/DEPLOYMENT_GATES_GR.md` – safety gates to public deployment.
- `db/0001_city_core.sql` – draft database schema. **Never execute on existing Finance DB.**
- `docs/CITY_AUTH_2FA_GR.md` – new CITY authentication and TOTP local setup and reversible Finance retirement.

## Infrastructure plan
- Existing Debian 13 Hetzner host and Nginx; own CITY PostgreSQL and embedded Better Auth/TOTP in Next.js, **no Keycloak**. Production host RAM sizing and deployment remain gated.
- The previous `ILUMA CORE` Recovery Kit concerns **legacy Finance** and should not be executed without dependency review. This starter is named `ILUMA CITY` exclusively.

## License / source
The UI/code here is original; the third-party Advon app serves as a functional reference, not a repository to copy from.
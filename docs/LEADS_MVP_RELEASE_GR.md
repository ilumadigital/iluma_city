## Production login after DB-user cutover — OPERATOR CONFIRMED (2026-11-27)

The operator explicitly confirmed that **normal production login with TOTP/2FA still works** following the successful live `CITY_DATABASE_URL` cutover from `city_user` to `city_auth_app`. This completes the production authentication continuity acceptance gate; no auth rollback is warranted.

**Remaining MVP release tasks:** provision first CRM organization/owner, configure dedicated restricted `city_crm_app` CRM connection without modifying auth, verify Leads staging E2E, configure protected GitHub CD environment/secrets, merge/release PR #12. No new public ports or replacement of live post-cutover Compose with the repository's older template.

---

# ILUMA CITY — first real Leads delivery (do not blindly deploy)

**Outcome:** after approved deployment, authenticated ILUMA user with 2FA
can create a Lead from the `/leads` UI, reload, and see the same row
persisted in PostgreSQL `city_crm.leads`.

## What this branch provides
- Built on original `feat/city-auth-totp` source (Better Auth 1.7.27).
  Preserves its auth handlers and TOTP logic. Does not ship a duplicate auth.
- Replaces Leads fixture UI with actual GET/POST `/api/city/leads`.
- Verifies existing Better Auth session, enforces 2FA and membership,
  uses a dedicated `city_crm_app` PostgreSQL connection and per-transaction
  RLS tenant ID, and includes CSRF origin and idempotency checks.
- CRM API stays OFF by default; `CITY_CRM_ENABLED=true` is opt-in.
- Database migration already applied in production. **DO NOT RUN IT AGAIN.**
- One-time first org/member provisioning SQL is in
  `db/ops/0001_bootstrap_iluma_owner.sql`. **Do not run without a fresh
  backup and verifying exactly one active 2FA administrator.**
- All non-Leads dashboards are still sample data.

## Remaining deployment gates
1. **DONE 2026-11-27:** production auth connection cut over from privileged
   `city_user` to restricted `city_auth_app`. Operator output confirmed
   `CUTOVER SUCCESSFUL`, actual running DB identity
   `city_auth_app`, `SUPERUSER=false`, `BYPASSRLS=false`,
   health=200, unauthenticated get-session=200 and protected API=401.
   Backup created, archive validated, rollback files retained locally.
   Do not repeat the cutover or casually invoke rollback.
   Production login/2FA continuity was subsequently operator-confirmed.
2. **Next:** establish GitHub Actions deployment with immutable Git SHA
   images and rollback to the prior retained image. The code branch
   contains prior Compose config targeting `city_user`; **never overwrite
   the modified live Compose or auth secret with this older source file.**
3. Deploy this branch on private staging, matching the same auth URL
   and version as current live. Test fresh login and TOTP.
4. **DONE 2026-11-27:** the operator created one `ILUMA DIGITAL`
   organization and one owner membership in production; SQL result:
   `organizations=1`, `members=1`. Do not run bootstrap a second time.
5. Provision the **root-only** host file
   `/opt/iluma-city-private/.env.city-crm` (mode `0600`), containing
   `CITY_CRM_DATABASE_URL=postgresql://city_crm_app:...@db:5432/iluma_city`
   with percent-encoded credential. Never print or commit the URI.
   The versioned `deploy/compose.city-crm.override.yaml` attaches this
   env file to **only** the app and sets `CITY_CRM_ENABLED=true`.
   Release workflow adds the override to the current post-cutover host
   Compose using `docker compose -f base -f overlay`, leaving the
   production base, auth secret, and database container untouched.
6. Verify both DB identities as non-superuser and no BYPASSRLS.
7. Enable `CITY_CRM_ENABLED=true` only after authenticated E2E:
   create Lead, reload UI, confirm persistence, reject invalid sessions
   and users outside the current organization, and verify rollback.
8. Keep Nginx Basic Auth and HTTPS in front of `city.iluma.gr`.
   Never deploy both old `public.city_leads` model and new
   `city_crm.leads` model as parallel sources of truth.

**Release deliberately not yet authorized by this draft PR.** No production
environment values, passwords, recovery codes or session tokens belong
in GitHub/chat.

## CI/CD release workflow — versioned, not activated

A single versioned workflow now lives at
`.github/workflows/city-deploy.yml`:

- Manual `workflow_dispatch` on `main` only; use a protected GitHub
  environment named `production` with required reviewer approval.
- Requires GitHub Environment secrets `CITY_DEPLOY_HOST`,
  `CITY_DEPLOY_SSH_KEY`, and `CITY_DEPLOY_KNOWN_HOSTS`.
- Runs TypeScript + Next build, creates `iluma-city-app:<git_sha_12>`,
  transfers image over pinned SSH, and deploys **only** the app using
  the existing post-cutover host Compose (never uploads old Compose).
- Deploys only the version-controlled CRM overlay onto the host;
  no credentials are included, and it does NOT overwrite the live base
  Compose. Its CRM DSN is read solely from root-owned `.env.city-crm`.
- Before touching the running app, insists on matching live auth
  secret/origin/URL, restricted `city_auth_app` and `city_crm_app` URLs,
  `CITY_CRM_ENABLED=true`, and at least one provisioned CRM owner.
- Verifies container health + `/api/health`, attempts image-only
  rollback on failure. Image rollback is not a DB/config rollback.
- Operator-confirmed owner bootstrap is complete. It is **NOT** ready
  to run until the main-branch PR integration, protected environment,
  SSH secrets, root-only CRM URL provisioning and staging acceptance.
- Do not run the old ad hoc `city-auth-cutover.py` a second time;
  the completed production DB-user cutover is already verified.


## Release PR towards main

PR #13 (`https://github.com/ilumadigital/iluma_city/pull/13`) now targets
`main` as a **draft** with Better Auth + Leads + CI/CD.
TypeScript/build and isolated forced-RLS checks on PR #13 were reported
successful before the overlay revision; rerun latest checks before merge.


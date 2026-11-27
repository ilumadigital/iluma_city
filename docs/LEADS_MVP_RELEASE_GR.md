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
   Production browser login/session continuity has not been retested.
2. **Next:** establish GitHub Actions deployment with immutable Git SHA
   images and rollback to the prior retained image. The code branch
   contains prior Compose config targeting `city_user`; **never overwrite
   the modified live Compose or auth secret with this older source file.**
3. Deploy this branch on private staging, matching the same auth URL
   and version as current live. Test fresh login and TOTP.
4. Provision `city_crm` org and first owner only once, separately,
   after verified backup.
5. Add **distinct** `CITY_CRM_DATABASE_URL` pointing to
   `postgresql://city_crm_app:...@db:5432/iluma_city`.
   `CITY_DATABASE_URL` must independently point to `city_auth_app`.
   Ensure URI-percent-encoding of any reserved password characters.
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

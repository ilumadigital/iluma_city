# ILUMA CITY — verified auth schema and staged permission plan (27 Nov 2026)

## Production read-only evidence (supplied by VPS operator)

Restored backup table counts match original:
- public."user": 1
- public.account: 1
- public.session: 6
- public."twoFactor": 1
- public."rateLimit": 3
- public.verification: 0

12 constraints:
- primary keys for all six tables;
- account_userId_fkey, session_userId_fkey and twoFactor_userId_fkey
  reference public."user"(id) with ON DELETE CASCADE;
- unique user.email, session.token, rateLimit.key.

14 indexes include:
- FK indexes account_userId_idx, session_userId_idx, twoFactor_userId_idx;
- twoFactor_secret_idx, verification_identifier_idx;
- PK and unique indexes.

Two permission-group roles now exist in production, and both have:
NOLOGIN, NOSUPERUSER, NOBYPASSRLS, NOCREATEDB, NOCREATEROLE.

**These constraints are structurally consistent with Better Auth, not proof that
the deployed application uses the exact version/configuration in this draft PR.**
The single 2FA row and six sessions must be preserved. Do not print raw rows.

Better Auth 1.7.3+ does not require an account.issuer column, so the observed
missing column by itself is NOT a schema migration reason.
Source: https://better-auth.com/docs/guides/1-7-upgrade-guide

## Planned first live permission change — staged/inert

Grant ONLY to NOLOGIN group role `city_auth_runtime`:
- schema public: USAGE
- public tables user, account, session, twoFactor, rateLimit, verification:
  SELECT, INSERT, UPDATE, DELETE

Do not grant CREATE, TRUNCATE, REFERENCES, TRIGGER, or ownership.
Do not grant table privileges to PUBLIC, city_crm_runtime or any login role.

**Before applying** verify live DB name, that both NOLOGIN groups remain
non-superuser/NOBYPASSRLS and currently have no member roles. The ACL grant
changes privileges, but cannot create live network access until future
reviewed LOGIN role provisioning and membership.

After later plugin/version comparison, create two independently credentialed
LOGIN roles (proposed `city_auth_app`, `city_crm_app`), granting each exactly
its matching permission group with inheritance. Never use existing city_user.
The auth app login must not inherit CRM privileges and vice versa.

## Remaining auth gate (before enabling)

- Exact Better Auth version and plugins that created the 6 public tables;
- full column nullability/default and schema validation, NOT just constraints;
- original Better Auth secret retained privately (never in repo/chat);
- cookie domain/origin and 2FA test on isolated restore;
- auth runtime role ACL integration test; no auto migration;
- verify user IDs and membership provisioning from authenticated sessions.

The CRM SQL migration has not yet been deployed on the Hetzner server.

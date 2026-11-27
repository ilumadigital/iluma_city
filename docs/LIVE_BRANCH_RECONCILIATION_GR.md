## Production auth least-privilege cutover SUCCESSFUL — 2026-11-27

The operator executed the already-created `/root/city-auth-cutover.py`
despite the intervening recommendation to avoid ad hoc scripts. Verified output:
`CUTOVER SUCCESSFUL`, actual running DB identity `city_auth_app`
(SUPERUSER=false, BYPASSRLS=false), health HTTP 200,
unauthenticated get-session HTTP 200, unauthenticated protected API
HTTP 401. Backups and rollback created/validated by operator output.
Rollback path remains held privately on server; **do not run unless
an actual fault is observed**. This does not prove existing browser
sessions after cutover; authenticated production login remains to be
verified naturally as part of release. The source Compose remains
outdated and must NOT overwrite the host post-cutover Compose.

GitHub draft PR #12 now contains a single manual-release workflow
`.github/workflows/city-deploy.yml` (targeting `main`, requiring
protected production environment and SSH secrets). CD is proposed
and not yet active; there has been no new production Leads deployment.

---

## Production Docker-network restricted auth connection PASSED — 2026-11-27

User ran `postgres:16` psql client container on production Docker bridge
`iluma-city-private_default` targeting `db:5432/iluma_city` using
`city_auth_app` and its own password prompt. Results:
- `current_database=iluma_city`, `current_user=city_auth_app`.
- `rolsuper=false`, `rolbypassrls=false`.
- `SELECT count(*) FROM public."user"` returned `1`.
- `has_schema_privilege(current_user,'city_crm','USAGE')=false`.
- Live Compose metadata: project `iluma-city-private`, service `app`,
  working directory `/opt/iluma-city-private`, config
  `/opt/iluma-city-private/compose.city-hetzner-private.yaml`.

Production runtime STILL uses legacy `CITY_DATABASE_URL` as `city_user`
(SUPERUSER/BYPASSRLS). Next step is READ-ONLY inspection of Compose
effective app environment presence, DSN *username/db/host only*,
and service-level env interpolation. Do not dump secrets or config.
Need preserve original `BETTER_AUTH_SECRET`, URL and original production
application image, with pre-cutover encrypted backup and rollback.

---
## COMPLETE restricted-privilege staging 2FA challenge PASSED — 27 Nov 2026

Operator ran end-to-end synthetic-login challenge using the exact live
Next.js Docker image against isolated PostgreSQL staging, connected as
`city_auth_stage` (non-SUPERUSER, no BYPASSRLS). The staged user had
verified TOTP enabled and the staged secret was distinct from production.

| Test | Observed |
|---|---|
| Password login | HTTP 200 |
| twoFactorRedirect | true |
| Challenge cookie received | true |
| Full session before TOTP | false |
| Protected `/api/city/me` before TOTP | HTTP 401 |
| TOTP challenge verify | HTTP 200 |
| Full session after TOTP | true |
| Protected `/api/city/me` after TOTP | HTTP 200 |
| Overall | `STAGING FULL LOGIN + 2FA: PASS` |

**This validates the existing container's full sign-in/TOTP/session
workflow with restricted staging privileges.** It does not prove
production-session continuity at cutover, because staging used its own
secret and cloned DB with synthetic user. Production still connects as
`city_user` (SUPERUSER, BYPASSRLS) and needs reviewed remediation.

### NEXT GATE — network-level production auth-role connection (READ ONLY)

Run a short-lived PostgreSQL 16 `psql` client on the same Docker
`iluma-city-private_default` network as the production Next.js app,
prompting interactively for the `city_auth_app` password with `-W`.
Connect to `db:5432/iluma_city` using `city_auth_app` and run only
`SELECT current_user, current_database(), rolsuper, rolbypassrls` from
`pg_roles`, checking both privilege flags false; optional SELECT count
from public.user and city_crm schema-USAGE check. Do not print password
or DSN, change live env/Compose, restart, or run migrations.

Then inspect container Compose labels and configuration *file locations
only*, never dump `docker compose config`, Docker environment values,
`docker inspect .Config.Env`, secrets or raw config contents.

Only after preflight: a reviewed backup+rollback plan for replacing
`CITY_DATABASE_URL` to use `city_auth_app` with exact original auth
secret and URL, limited authentication routes only; CRM remains OFF.

---
## Staging TOTP enrollment verification PASSED — 27 Nov 2026

Only on synthetic staged user and isolated stage app/database:
- TOTP enrollment record found;
- synthetic password login HTTP 200;
- TOTP verification `POST /api/auth/two-factor/verify-totp` HTTP 200;
- `public."user"."twoFactorEnabled"=true`;
- matching `public."twoFactor".verified=true`;
- `STAGING TOTP VERIFICATION: PASS`.

No production rows or sessions were changed; no TOTP secrets or codes
were shared. TOTP URI and backup codes remain in root-owned 0600 files.

**Next independent gate:** fresh password sign-in for the same synthetic
user must return `twoFactorRedirect=true` and temporary challenge cookie;
no usable session or `/api/city/me` access before TOTP;
successful second-factor verification must mint full session whose
user ID matches the synthetic user and unlock `/api/city/me`.
Keep `trustDevice=false`; never print bearer/cookie/TOTP details.

---
## Staging 2FA TOTP enrollment prepared — verified 27 Nov 2026

On isolated `iluma-city-stage-app`, synthetic staging user identity
and session were verified; POST `/api/auth/two-factor/enable`
returned HTTP 200 and both a TOTP URI and recovery codes.
Secrets were written only to `/root/.iluma-city-stage-test-totp.json`
with `0600 root` permissions, never printed or shared.

**Not yet completed:** confirm TOTP enrollment with the
`/api/auth/two-factor/verify-totp` endpoint, assert staging
`user.twoFactorEnabled=true` and `twoFactor.verified=true`,
then test fresh sign-in returning a TOTP challenge and challenge
verification issuing a full session. Keep `trustDevice=false`.

Use only the synthetic test user, private staging network and
staging-only DB; never print TOTP secrets, codes, cookie values
or recovery codes. Better Auth docs explain that TOTP enrollment
normally needs explicit verification before 2FA is enabled.

---
## Synthetic staging password login and 2FA gate PASSED — 27 Nov 2026

Operator created a fresh synthetic user exclusively in `iluma_city_stage`
(not a copied production user), using a Better Auth compatible scrypt
credential, in the isolated stage backend and DB with least-privileged
`city_auth_stage`. Verified:

- synthetic user created;
- password sign-in HTTP 200;
- `/api/auth/get-session` HTTP 200 with session user ID matching synthetic user;
- `/api/city/me` HTTP 403 *before* enrolling 2FA;
- staging test credentials file `/root/.iluma-city-stage-test-user.json`
  root-owned permissions 0600; no passwords/session cookies shared.

This proves working password hashing and session creation using
the production image with unprivileged staging DB access; does not
yet prove TOTP enrollment/challenge or production session continuity.

### Next TOTP stage
Use only synthetic staged identity, verify no existing TOTP record and
`twoFactorEnabled=false`, perform `POST /api/auth/two-factor/enable`
with staged signed-in cookie and synthetic password. Confirm
`totpURI` present without printing, and store temporary TOTP URI
and backup codes only in root-owned 0600 file, never chat/logs.
Default `skipVerificationOnEnable=false` means second step required.
Version-sensitive `verify-totp` enrollment behavior must be tested
separately before claiming complete 2FA integration.

---
## Staging auth schema inspection PASSED — 2026-11-27

User-provided read-only `information_schema.columns` output confirms
32 columns spanning Better Auth tables `account` (13), `twoFactor` (7),
and `user` (12), with TEXT user/account IDs and expected
credential-provider account model. The `account.updatedAt` column
is NOT NULL with no default, as is `user.emailVerified`.
No authentication data or secret values were exposed.

### Synthetic login gate

Use only `iluma-city-stage-app` and the staged DB `iluma_city_stage`,
ensure exact DB role `city_auth_stage` without superuser/BYPASSRLS.
Generate a fresh, random `@example.invalid` user and credential account
**only in staging**. Better Auth normally owns password hashing;
if populating synthetic rows directly, use an isolated test password
and source-verified Better Auth 1.7.x default scrypt parameters
`N=16384,r=16,p=1,dkLen=64`, `salt:hash` with NFKC, then
**prove** it using the live image's actual sign-in endpoint.
Store synthetic test credentials only in a root-readable file on
the VPS (0600); do not print or paste them into chat.
Verify unauthenticated 401, successful sign-in creates session,
`get-session` resolves synthetic user, and `city/me` denies access
until 2FA enrollment. The existing real staged user is never
selected for login, edited, or reset.
Any failure should stop and be diagnosed without touching production.

---
## Stage actual-image restricted role HTTP compatibility PASSED — 27 Nov 2026

Operator started the **exact live Docker image ID** as second staging-only
Next.js container `iluma-city-stage-app` on `iluma-city-stage-net`, no
host ports, no restart, with distinct stage auth secret and
stage-only `CITY_DATABASE_URL` pointing to `city_auth_stage`.
Actual DB verification from inside stage app: database `iluma_city_stage`,
connected role `city_auth_stage`, `rolsuper=false`, `rolbypassrls=false`.

Stage HTTP checks:
- `/api/health` → 200
- `/api/auth/get-session` without cookie → 200
- `/api/city/me` without cookie → 401
- synthetic invalid email/password sign-in → 401
- Docker network internal-only, `PublishedPorts={}`, restart=`no`.

This proves unprivileged DB connection works for basic live-image auth
routes, NOT successful password login or TOTP/session continuity.
Do not perform production cutover until synthetic test principal
has authenticated and enrolled TOTP end-to-end on staging, and
rollout/rollback are confirmed. Do NOT share credential contents.

### Staging-only auth DDL inventory (read-only next gate)

Query just `information_schema.columns` for `public."user"`,
`public.account`, `public.twoFactor`; include column names, types,
nullable flags, and presence of defaults only. Do not SELECT rows.
This is necessary to construct a synthetic staging-only test identity
without modifying any cloned production user or TOTP seed.

---
## Restricted auth staging role PASSED — 27 Nov 2026

Operator created a staging-only login `city_auth_stage` in isolated
`iluma-city-stage-pg16`, database `iluma_city_stage`.
Actual client connection via the internal-only Docker network succeeded.
Verified `rolsuper=false`, `rolbypassrls=false`, six auth tables present,
and all six grant SELECT/INSERT/UPDATE/DELETE to this identity.
Stage password was generated in a root-only env file, not shared.
**Production still runs `CITY_DATABASE_URL` with privileged `city_user`;**
no production changes have yet occurred.

Next gate: run a *second isolated Next.js app container* from the exact
live image ID, on the staging internal-only network, with a distinct
staging Better Auth secret and `CITY_DATABASE_URL` pointing exclusively
to staged `city_auth_stage` at `stage-db:5432/iluma_city_stage`.
Do not mount prod directories, expose host ports, run auth migrations,
or use real production Better Auth secret/passwords in the staging app.
Test no-cookie session, `/api/city/me` 401, and a synthetic invalid
sign-in request with no existing email, reporting response status only.
Do not claim live 2FA compatibility from these tests alone.

---
## Staging restore verified — 2026-11-27

Operator executed isolated staging PostgreSQL restore on a Docker internal-only
bridge `iluma-city-stage-net` with container `iluma-city-stage-pg16`, no published
ports, restart policy `no`. Verified staging DB `iluma_city_stage` includes
six auth tables, one user, six sessions, one 2FA row, and *no* `city_crm` schema
(source was the verified pre-CRM migration backup).

Next step is a new staging-only `city_auth_stage` LOGIN role with separate
random password saved in a root-only permissions-restricted env file,
granting DML solely on six authentication tables. Verify it as a client
on the internal Docker network using the locally available PostgreSQL 16
image. Do not run Better Auth migrations, use production passwords,
or modify production roles, databases, app image, or environment.

---
## Staging resources gate passed — 27 Nov 2026

Operator reports VPS `/` 75 GiB, 31 GiB used, 42 GiB free (43%);
PostgreSQL 16 image present locally; Docker image inventory 12 images
and 24 volumes. Fresh pre-migration PostgreSQL backup exists at
`/root/iluma-city-db-backups/iluma_city_pre_crm_20261127T124724Z.dump`
(12,466 bytes), and was generated by a preflighted backup step.

Plan: build staging via a **new Docker internal-only bridge network**
and `postgres:16` container with no published host port, no existing
production mounts/networks, no restart policy, and tmpfs-backed
ephemeral PGDATA. Restore pre-CRM backup into a new isolated
`iluma_city_stage` database with `pg_restore --no-owner --no-acl`.
Strong per-staging-cluster bootstrap password lives in a 0600 root-only
env-file; no secrets/logs or database contents go into GitHub or chat.
Stage must NEVER use live `city_user` or production URLs. Do not
alter/revoke production roles or `CITY_DATABASE_URL` in this step.
Network and tmpfs are intentionally ephemeral; the operator must
treat the source backup as sensitive and securely remove staging
containers and credentials at test completion.

Once restored, use staging-only `city_auth_stage` LOGIN role and grants
before running Better Auth 1.7.27 from `feat/city-auth-totp`, keeping
production session/2FA data untouched.

---
## Auth least-privilege permission gate PASSED — 27 Nov 2026

Operator authenticated as the REAL `city_auth_app` LOGIN role against
database `iluma_city` and verified:

- `current_user=city_auth_app` and `current_database=iluma_city`.
- `has_schema_privilege(current_user,'city_crm','USAGE')=false`.
- All six Better Auth tables (`account`, `rateLimit`, `session`,
  `twoFactor`, `user`, `verification`) return true for each of
  SELECT, INSERT, UPDATE, DELETE.
- No production rows were modified (SELECT-only test).

This proves DML permissions needed for the reviewed tables; it does not
yet demonstrate Better Auth 1.7.27 runtime/session/2FA compatibility.

### Next: isolated staging authentication compatibility

1. Keep the live image and `CITY_DATABASE_URL` untouched during testing;
   the existing live DSN uses `city_user` SUPERUSER/BYPASSRLS.
2. Use an isolated PostgreSQL 16 clone from an authenticated, verified
   backup (do not transfer decrypted backups through chat or GitHub).
3. Recreate least-privilege `city_auth_app` only in the staging
   PostgreSQL cluster with a separate staging password.
4. Run the existing `feat/city-auth-totp` source (Better Auth 1.7.27;
   plugins admin+twoFactor) on private staging, point its `CITY_DATABASE_URL`
   at staged `city_auth_app` rather than `city_user`, and preserve
   matching config only within the isolated staging test.
5. Validate DB queries, login/password and TOTP, invalid/no-cookie 401,
   session expiry, rate limit behavior, read/write privileges and
   shutdown/rollback. Do not run automatic Better Auth schema migrations.
6. Only after tests pass, plan a backup + immutable image +
   environment cutover and health verification with immediate rollback.

**Important:** The six-grants test is now complete. No new live database
schema migration or user/role changes are required at this stage.

---
## VERIFIED P0 runtime DB privilege exposure — 2026-11-27

Operator ran a live readonly `pg` connection from the actual Next.js
container using the existing `CITY_DATABASE_URL` (without printing URL).
Result:
```
DATABASE: iluma_city
CONNECTED ROLE: city_user
SUPERUSER: true
BYPASSRLS: true
```

Impact: The current preview app runs DB queries with PostgreSQL SUPERUSER
and BYPASSRLS capabilities; any `city_crm` RLS guarantee is void if CRM
queries are routed over this existing privileged pool. This does *not*
mean unauthorized access has happened; it identifies a dangerous runtime
configuration.

### Non-negotiable remediation gates
1. No deployment or use of the legacy `feat/city-leads-persistence` DB
   helper because it explicitly enforces user `city_user`.
2. Do not modify active `CITY_DATABASE_URL` or rotate auth secret
   before staging has confirmed current Better Auth session and TOTP
   compatibility on `city_auth_app`.
3. Verify SELECT and write *privileges* for all 6 Better Auth tables
   with the existing restricted `city_auth_app` identity. No writes in
   production during preflight.
4. Test the current auth source (branch `feat/city-auth-totp`,
   Better Auth 1.7.27) on isolated staging against a restored copy
   and restricted role, without exposing account/session/2FA secrets.
5. Prepare two separate DSNs: `CITY_AUTH_DATABASE_URL` for
   `city_auth_app`, `CITY_CRM_DATABASE_URL` for `city_crm_app`.
   Ensure neither connection uses SUPERUSER/BYPASSRLS.
6. Require verified session and 2FA, membership and RLS tenant context;
   compare old and new route behavior before cutover, preserving
   `BETTER_AUTH_SECRET`, URL, and existing cookies.
7. Only after an explicit reviewed cutover, switch production
   authentication off `city_user`; monitor errors; retain rollback.

Do not claim production is fully RLS-isolated until the live app
stops using its privileged connection for application queries.

---
# Critical source reconciliation: Live CITY vs GitHub branches (2026-11-27)

## Live HTTP + manifest observations
- `/api/auth/get-session` => 200 application/json `null` without cookies.
- `/api/city/me` => 401 JSON with no cookie.
- `/api/city/leads` => 404. Unknown route => 404.
- Running standalone image manifest has `/api/auth/[...all]/route`,
  `/api/city/me/route`, `/api/health/route`.
- Node can resolve `next@16.4.6`, `pg@8.23.1`; direct `better-auth`
  resolution fails from standalone CWD. This does NOT prove it is absent.
- Runtime environment has `CITY_DATABASE_URL`, `BETTER_AUTH_URL`,
  and `BETTER_AUTH_SECRET`. No separate auth/CRM connection variables.
- OCI Git revision label not present.

## Existing GitHub branches — important reconciliation
- `feat/city-auth-totp` (`PR #6`) contains original Better Auth
  `1.7.27`, plugin `admin` and `twoFactor`, and both live route names.
  It uses `CITY_DATABASE_URL` in `lib/auth.ts`.
- `feat/city-leads-persistence` (`PR #7`) has a `lib/city-db.ts`
  that **explicitly requires `url.username === 'city_user'`**.
  That role is SUPERUSER and BYPASSRLS in production, so this
  implementation must NOT be deployed unchanged.
- `feat/city-quick-log-persistence` (`PR #9`) builds upon the original
  `public.city_leads` and `public.city_organizations` flat tables.
- Production now has separate empty `city_crm.leads`, `city_crm.members`,
  `city_crm.organizations` and other forced-RLS tables created by
  `db/migrations/0002_city_crm_foundation.sql`.

## Architecture decision required before merging any app PR
The old Leads/Quick Log implementations target a different data model
from the already deployed `city_crm` schema. Do NOT run their migrations
(`city:leads:migrate`, `city:activities:migrate`) or merge/deploy them
without a reviewed canonical-schema migration/adapter plan.
Choose one source of truth and align backend routes, membership model,
RBAC rules, 2FA checks, audit logging, and UI to it. Do NOT create two
parallel live lead tables with conflicting state.

## Immediate safety check — read only
The live auth source uses `CITY_DATABASE_URL`. The effective connected
DB user is still unknown; because `city_user` is privileged, audit this
WITHOUT printing the URL:

```bash
docker exec -i iluma-city-private-app-1 node <<'NODE'
const { Client } = require('pg');
(async () => {
 const raw=process.env.CITY_DATABASE_URL;
 if(!raw){console.log('CITY_DATABASE_URL: NOT SET');return;}
 let u; try{u=new URL(raw);}catch{console.log('INVALID CITY DATABASE URL');return;}
 if(u.pathname!=='/iluma_city'){console.log('REFUSED: URL does not target iluma_city');return;}
 const db=new Client({connectionString:raw,connectionTimeoutMillis:4000,application_name:'city_db_readonly_audit'});
 try{
  await db.connect();
  await db.query('BEGIN READ ONLY');
  const q=await db.query("SELECT current_database() db, current_user db_user, rolsuper, rolbypassrls FROM pg_roles WHERE rolname=current_user");
  await db.query('ROLLBACK');
  const x=q.rows[0];
  console.log('DATABASE:',x.db);
  console.log('CONNECTED ROLE:',x.db_user);
  console.log('SUPERUSER:',x.rolsuper);
  console.log('BYPASSRLS:',x.rolbypassrls);
 }catch(e){console.log('AUDIT FAILED:',e.code||e.name);process.exitCode=1;}
 finally{await db.end().catch(()=>{});}
})();
NODE
```

Only one read-only transaction; no secrets/passwords printed. Do not
alter `CITY_DATABASE_URL` or auth secrets until original deployed auth
can be tested using `city_auth_app` and preserved 2FA/session flows.

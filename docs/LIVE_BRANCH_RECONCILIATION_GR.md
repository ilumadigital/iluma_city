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

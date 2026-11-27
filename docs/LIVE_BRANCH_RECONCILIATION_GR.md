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

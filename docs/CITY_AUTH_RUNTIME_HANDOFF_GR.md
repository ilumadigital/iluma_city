# CITY — auth and DB runtime handoff (27 Nov 2026)

## Current verified state
- Dedicated CITY PostgreSQL `iluma_city` has `city_crm` schema and 5 RLS-forced tables.
- Encrypted off-host backup verified and restored successfully to an isolated PostgreSQL 16.
- Two NOLOGIN permission groups and two LOGIN users created; access restrictions verified.
- Existing authentication DB holds 1 user, 6 sessions, and 1 two-factor record.
- `BETTER_AUTH_SECRET` and `BETTER_AUTH_URL` are SET in running Next.js preview container.
- `CITY_AUTH_DATABASE_URL`, `CITY_CRM_DATABASE_URL` and `CITY_CRM_ENABLED` are NOT SET.
- Actual Better Auth code/config producing legacy tables has NOT been identified.

## Feature gates (both OFF by default)
`CITY_AUTH_ENABLED=false` keeps /api/auth/* disabled.
`CITY_CRM_ENABLED=false` keeps /api/city/leads disabled.
CRM API requires **BOTH** to be explicitly enabled, as well as both restricted
database connections, valid verified Better Auth session, and organizational membership.
Do not enable these yet; currently only preview is deployed.

## Safe host audit (no secrets, no env value dumps)

```bash
echo '=== BETTER AUTH ENV COMPATIBILITY ==='
docker exec iluma-city-private-app-1 node -e '
 const v=process.env.BETTER_AUTH_URL;
 let valid=false; try { const u=new URL(v); valid=u.protocol==="https:" &&
    u.hostname==="city.iluma.gr"; } catch {}
 console.log("BETTER_AUTH_URL is public HTTPS CITY origin: " + (valid?"YES":"NO"));
 const s=process.env.BETTER_AUTH_SECRET;
 console.log("BETTER_AUTH_SECRET has at least 32 chars: " +
    ((s||"").length>=32?"YES":"NO"));
 for (const k of ["CITY_AUTH_ENABLED","CITY_CRM_ENABLED",
   "CITY_AUTH_DATABASE_URL","CITY_CRM_DATABASE_URL"])
   console.log(k+": "+(process.env[k]?"SET":"NOT SET"));
'
echo '=== PREVIEW AUTH ROUTE STATUS ==='
curl -sS --max-time 8 -o /dev/null -w 'HTTP %{http_code}\n' \
  http://127.0.0.1:3006/api/auth/get-session
echo '=== CITY HEALTH ==='
curl -fsS --max-time 8 http://127.0.0.1:3006/api/health
echo
```

Review this output before any deploy; HTTP 404 for auth is expected if the
live container is the original Phase 0 preview without auth handlers.
The presence of secrets in an environment **does not prove** an auth handler
or valid session is present.

## Must verify before enabling
- SHA / deployed source and original Better Auth version + exact plugin config.
- Existing 2FA `issuer`, fields, secret and recovery behavior; never log secrets.
- Runtime env URLs use separate `city_auth_app` / `city_crm_app` credentials
  and point ONLY to the CITY database (never Finance/Keycloak).
- Password URL encoding for reserved characters if using PostgreSQL connection strings.
- Auth/CRM HTTP routes disabled unless approved double gates are enabled.
- Confirm organization membership exists via separately reviewed DBA provision.
- Real authenticated session read; no direct user-id header accepted.
- Test direct route access without Nginx Basic Auth and via HTTPS protected origin.
- Actual production DB auth+CRM E2E tests, including 2FA and cross-tenant isolation.

Nothing in this document authorizes enabling flags or changing app secrets.

# ILUMA CITY — Phase 1 CRM foundation (draft; NOT deployed)

Date: 26 Nov 2026. Environment evidence from production-safe read-only checks:
- CITY preview responds on 127.0.0.1:3006 with mode=preview.
- CITY PostgreSQL 16 accepts connections; app-to-db TCP is reachable at db:5432.
- CITY database has six preexisting authentication-shaped tables in public:
  account, user, session, verification, twoFactor, rateLimit.
- Current CITY app reports no DATABASE_URL/PG* environment config.
- BackStage /api/tickets and /api/auth/me return HTTP 401 (authentication required);
  /api/health returns 404, so do not treat that route as a health contract.
- Exact deployed BackStage source revision and CITY auth secret/configuration remain unverified.

## This draft PR includes

- One-time SQL migration to a NEW city_crm schema:
  organizations, members, clients, leads, activities.
- Forced row-level security; app access is constrained by per-transaction
  app.city_user_id and app.city_org_id settings.
- Composite tenant-aware foreign key constraints and idempotency keys to
  reject duplicate lead creation and duplicate activities.
- Feature-gated Better Auth server handler and /api/city/leads GET/POST.
- New leads are added with a single creation activity in the same transaction.
- Application code does not execute SQL migrations automatically.

This does not yet implement a production login UI, Quick Log, BackStage sync,
Calendar sync, or reconciliation. Existing visual preview still uses fixtures.

## Safety gates — all REQUIRED before changing VPS or enabling CRM

1. Take and verify encrypted off-host backup of CITY PostgreSQL.
2. Confirm whether the six existing public tables are actually from Better Auth;
   verify version, plugins, 2FA configuration and schema constraints without
   reading raw passwords, access tokens, sessions or 2FA secrets.
3. Find the **original** auth secret and preserve it securely if existing
   sessions/2FA data need to remain valid. Never paste it into chat/GitHub.
   If a secure original secret cannot be identified, define a separate,
   reviewed migration/reset plan before switching auth on.
4. Check that the app database role is NOT a superuser and lacks BYPASSRLS;
   confirm it can use only the intended CITY database/schema.
5. Check the migration in an isolated clone of CITY DB, including RLS
   select/insert/denied role behavior. Never apply against Finance/Keycloak DB.
6. Provision organization membership only via a separately privileged
   database/admin migration reviewed for correct existing user IDs.
   No public sign-up endpoint is enabled.
7. Verify HTTPS origin, secure cookies, proxy headers, CSRF protections,
   admin/2FA plugin compatibility, correct session rotation, rate limits.
8. Run E2E checks with at least two organizations and read/write/viewer roles.
9. Separate reviewed operations change: configure private environment,
   deploy, apply migration once and enable CITY_CRM_ENABLED=true.
10. Monitor and retain rollback plan. Public CITY stays Basic-Auth-protected
    until complete authenticated authorization testing is accepted.

No automatic use of npx auth migrate on the existing six public auth tables.
No direct database connection from the browser.

## First acceptance tests (staging, after approved gating)

- Unauthenticated GET /api/city/leads => 401.
- With CITY_CRM_ENABLED=false, any /api/city/leads => 503.
- Valid authenticated user without membership => 403.
- Same user in two organizations without org header => 409.
- Viewer can GET but cannot POST (403).
- Sales member can create a lead in their org (201).
- POST with same idempotency-key yields 200 and the same lead ID.
- One lead creation causes exactly one activity record.
- Org A cannot GET or POST into org B, even with x-city-organization-id header.
- RLS prevents a separate DB role without required settings from reading data.
- A transaction with the wrong organization cannot create cross-tenant FK.
- A failed activity insertion rolls back lead creation.
- On restart, the lead and activity persist; dashboard is still fixture-driven
  until later frontend PR.

## API contract (not active until gates pass)

GET /api/city/leads
- Better Auth authenticated session cookie.
- Optional x-city-organization-id UUID for users with multiple memberships.
- JSON { organization_id, leads: [...] }.

POST /api/city/leads
- Better Auth authenticated session cookie, roles owner/admin/sales.
- Required idempotency-key (16–128 safe characters) generated once per UI action.
- JSON { "company_name": "Example Agency", "city": "Athens",
         "phone": "+30 210 0000000", "source": "manual" }.
- 201 new lead, 200 replay, 400 invalid, 401 session missing,
  403 wrong membership, 409 multi-org context missing, 503 disabled.
- Input validation must be revisited for international phone normalization and
  duplicate policy before CSV import.

## Deployment is deliberately NOT part of this PR

Do not copy these instructions into a production migration session without
the preceding checks. There are no credentials in this repository. Merging a
draft PR without proper review is not an approval to enable the feature.

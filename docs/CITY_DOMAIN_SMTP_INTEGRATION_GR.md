# ILUMA CITY — Domain, Auth, Hostinger Mail integration

**Staged code only.** Do not deploy this branch or enter real client data until its CI passes, previous Leads migration is reviewed, and backup/restore testing has completed. This branch builds on the **draft Leads PR #7**, itself built on the **draft Auth PR #6**.

## Verified infrastructure (operator's reports, 25–26 November 2026)

- DNS: `city.iluma.gr A 46.225.189.28` resolves via Hostinger DNS.
- Hostinger Mail MX records remain intact (do not replace them).
- Hetzner Nginx has a named `city.iluma.gr` HTTPS vhost and a Basic Auth gate (`citygate`). External HTTPS without credentials yields `401 Unauthorized`, expected.
- Let's Encrypt cert installed at `/etc/letsencrypt/live/city.iluma.gr`, issued successfully; HTTP-01 webroot at `/var/www/city-acme` still yields `city-acme-ready`.
- CITY application is isolated at host `127.0.0.1:3006`, with its own PostgreSQL Docker volume and independent Better Auth admin plus 2FA.

**OPEN VERIFICATION:** the previous operator instruction changed Better Auth origin in the server-local `compose.city-hetzner-private.yaml`, but no completion log has been received. Check rather than assume:

```bash
cd /opt/iluma-city-private
docker inspect --format '{{range .Config.Env}}{{println .}}{{end}}' iluma-city-private-app-1 | grep '^BETTER_AUTH_URL='
docker inspect -f '{{.State.Health.Status}}' iluma-city-private-app-1
```

Expected: `BETTER_AUTH_URL=https://city.iluma.gr` and `healthy`. No credentials are printed by these two specific checks. If not, **STOP** and correct the existing server-local Compose and app origin before testing login at domain. Do not replace the Compose file from GitHub over live customizations without reviewing a diff.

## Hostinger SMTP integration — code only until mailbox provisioned

The code pins SMTP to `smtp.hostinger.com:465` (implicit TLS). It does **not** send email until deliberately enabled using these settings in the private Docker app environment:

| Name | Meaning |
| --- | --- |
| `CITY_PUBLIC_ORIGIN` | `https://city.iluma.gr` — Compose source variable replacing the old hard-coded loopback origin |
| `CITY_SMTP_ENABLED` | `true` **only** when the rest is configured and tested |
| `CITY_SMTP_USER` | Dedicated **existing** Hostinger mailbox, ideally `city@iluma.gr` |
| `CITY_SMTP_PASSWORD` | The mailbox-specific SMTP password; keep server-only, never in GitHub/chat |
| `CITY_SMTP_FROM` | Same full email address as `CITY_SMTP_USER` |

The new Compose manifest exposes those variables to **app only**; tools retain database/auth access without SMTP secrets. The existing Hetzner Compose does **not** automatically update when a Docker image is transferred. Copy or merge the updated Compose definition only after a reviewed change plan; do not overwrite the working server configuration. Do not paste production `.env` into chats, shell logs or PRs.

With SMTP enabled, Better Auth now handles password reset via `/forgot-password` and `/reset-password`; the reset email contains a link pinned to the canonical HTTPS CITY origin. An accepted password reset revokes existing sessions. It preserves the enrolled 2FA secret, so the authenticator is still required on subsequent logins. User registration remains closed. **SMTP is not needed for login or the already working authenticator.**

Before enabling SMTP:
1. In Hostinger hPanel, provision a **dedicated** `@iluma.gr` mailbox (do not reuse personal/admin logins); record its own password offline. Existing MX records stay unchanged.
2. Verify an outbound delivery to a controlled recipient without changing SPF/DKIM/DMARC blindly. Existing mail authentication records should be inspected; don't create duplicate SPF TXT records.
3. Set the variables only on server via a root-only restricted secret file/secret mechanism, verify file permissions, and recreate **only** CITY app. Never test password resets on a real admin without confirmed account recovery codes.
4. Test one controlled password reset email, reset token expiration, renewed login + 2FA, and error behavior with SMTP disabled. Test no plaintext passwords/SMTP credentials appear in logs.
5. Use an off-host encrypted database backup and restore test before entering real customer information.

## Deployment safety gates

- Confirm GitHub Actions TypeScript + Next.js build is green for this exact branch SHA.
- Verify domain health independently (Nginx HTTPS gate + Better Auth public base URL).
- Do not upgrade BackStage/Finance/Keycloak, change host firewall rules, remove previous CITY image or drop CITY volumes.
- Check release scripts and version of remote Compose before deploying. Never directly run a new `docker compose up` for this branch without a compatible server-side Compose configuration and rollback plan.
- Quick Log, Board, Calendar and finance screens remain demo fixtures. Only Leads in PR #7 are designed to persist.

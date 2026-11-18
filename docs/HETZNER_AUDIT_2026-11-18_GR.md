# Hetzner assessment — ILUMA CITY / 18 Nov 2026

Source: user-supplied **read-only** terminal outputs, not a live server connection.

## Host resources

- Hetzner CPX22: 2 vCPU, 4 GB advertised RAM, 80 GB advertised local disk.
- `free -h`: 3.7 GiB actual system memory, 3.2 GiB used, **575 MiB available**, 151 MiB strictly free.
- Swap: 2.0 GiB total, **1.0 GiB used**. This does NOT prove swap is actively moving data; check `vmstat` and `/proc/pressure/memory`.
- Root filesystem: 75 GB, 25 GB used, **47 GB available** (35% use).

## Existing production services (Docker snapshot)

Compose projects: `iluma-finance` (5), `iradios-app` (3), `wg-easy` (1). `helpdesk-db` is also running independently.

| Container | Approx. current RAM | Observations |
|---|---:|---|
| finance-frontend | 2.2 MiB | Port bound to WireGuard `10.8.0.1:3005` |
| finance-backend | 23.4 MiB | Port bound to WireGuard `10.8.0.1:8000` |
| finance-postgres | 10.4 MiB | No published host port |
| keycloak | 299.9 MiB | Port bound to WireGuard `10.8.0.1:8081` |
| keycloak-postgres | 20.5 MiB | No published host port |
| iradios-app-backend | 654.9 MiB | Retain; unrelated to Finance transition |
| iradios-web | 1.6 MiB | Retain |
| helpdesk-db | 44.2 MiB | Retain |
| iradios-mongodb | 69.4 MiB | Retain |
| wg-easy | 20.4 MiB | Retain |

**Interpretation:** Removing Finance containers alone would free ~36 MiB in this snapshot. Keycloak + its database account for ~320 MiB, but cannot safely be retired until dependencies and data export/rollback requirements are checked. Other host processes account for part of the memory budget. No estimate for production Next.js can be trusted without actual load measurement.

## Security flags to audit

- `helpdesk-db`: `0.0.0.0:27020` / IPv6 all interfaces.
- `iradios-mongodb`: `0.0.0.0:4545` / IPv6 all interfaces.
- Binding to all interfaces does NOT prove Internet reachability; inspect associated Hetzner Cloud Firewall and host rules. Do not change port mappings before reviewing clients and dependencies.
- Never post `.env` contents, Compose secrets, Docker inspect environment values, access tokens, SQL dumps or backups to GitHub or chat.

## Next gate — no writes to host

Run `scripts/01_finance_dependency_audit_readonly.sh`. Review only sanitized output. Confirm Nginx routes, authentication dependencies, mounts and all storage paths. Check whether Keycloak authenticates **any** other application.

Then plan and test a portable Finance archive: source, Compose/config, versioned images, PostgreSQL logical dumps, Keycloak realm/user state if required, all persistent volumes, encrypted secrets envelope and restore procedure on a clean isolated host.

**NO** `docker compose down`, `down -v`, `docker system prune`, service stop, public preview deployment or `iluma-finance` migration until off-host archive and successful restore test are documented.

The existing `city.iluma.gr` is a target, not a deployed service.

# ILUMA CITY — Deployment gates

1. Phase 0 contains only fictional preview data and local UI interactions.
2. Do not expose preview to the Internet or point `city.iluma.gr` to it before secure authentication is implemented.
3. Audit Hetzner resource utilization (4 GB RAM, shared with BackStage/other apps).
4. Back up ILUMA Finance code, images, SQL dump, volume data and configuration. Store off-host; test restore before any retirement.
5. Production requires RBAC, secure sessions, validation, logs, backups, monitoring and rate limits.
6. `compose.preview.yaml` binds only `127.0.0.1:3006` by design.
7. Reuse the existing Nginx only after verifying configuration and conflicts.
8. The draft schema is for a **new, isolated database** only — never against the Finance DB.

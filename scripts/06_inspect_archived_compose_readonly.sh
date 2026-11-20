#!/usr/bin/env bash
# ILUMA CITY — local read-only review of archived Finance Compose topology.
# No docker run, docker load, compose up/down, SQL, network publishing, or writes.
# NEVER print .env values, Docker Compose full config, or private SQL contents.
set -Eeuo pipefail
umask 077

lab="${1:-$HOME/iluma-finance-recovery/restore-lab}"
source_dir="$lab/opt/iluma-finance"
compose="$source_dir/docker-compose.yml"

[[ -f "$lab/.ILUMA_CITY_RESTORE_LAB" ]] || {
  echo "Missing verified restore-lab marker; run script 04 first." >&2; exit 1;
}
[[ -f "$compose" && -f "$source_dir/.env" ]] || {
  echo "Archived Compose or .env missing. Do not use the production directory as fallback." >&2; exit 1;
}
for needed in docker python3; do
  command -v "$needed" >/dev/null 2>&1 || { echo "Missing: $needed" >&2; exit 1; }
done

echo "=== ARCHIVED FINANCE FULL-STACK PRECHECK — READ ONLY ==="
echo "Archive path: a local restore-lab (never server production paths)"
echo "SQL dumps present:"
for f in \
  "sql/finance-postgres-iluma_finance.dump" \
  "sql/keycloak-postgres-keycloak_db.dump" \
  "sql/finance-postgres-globals.sql" \
  "sql/keycloak-postgres-globals.sql"; do
  [[ -s "$lab/$f" ]] && echo "  $f: present" || echo "  $f: missing"
done
[[ -s "$lab/images/finance-and-keycloak-images.tar" ]] \
  && echo "Offline Docker image archive: present" \
  || echo "Offline Docker image archive: missing"
[[ -d "$source_dir/keycloak/themes" ]] \
  && echo "Keycloak themes directory: present" \
  || echo "Keycloak themes directory: missing"

echo
echo "=== ARCHIVED DOCKER COMPOSE — SANITIZED TOPOLOGY ONLY ==="
echo "Sensitive configuration is streamed directly into a Python filter."
echo "Do NOT run docker compose config alone or paste unredacted output."

# config is a LOCAL PARSE/RENDER operation. It does not start Docker services.
# Avoiding the Docker Compose config --format yaml output prevents accidental
# exposure of credentials from .env and service.environment.
if docker compose \
    --project-directory "$source_dir" \
    --env-file "$source_dir/.env" \
    --file "$compose" \
    config --format json 2>/dev/null | python3 -c '
import json
import sys
obj = json.load(sys.stdin)
services = obj.get("services", {})
if not isinstance(services, dict) or not services:
    raise SystemExit("No service objects were found in the archived Compose file")
for name, service in sorted(services.items()):
    print("SERVICE:", name)
    print("  image declared:", bool(service.get("image")))
    print("  build declared:", bool(service.get("build")))
    depends = service.get("depends_on") or {}
    print("  depends_on:", ", ".join(sorted(depends)) if isinstance(depends, dict) else ", ".join(depends))
    env = service.get("environment") or {}
    print("  environment key names ONLY:", ", ".join(sorted(env)) if isinstance(env, dict) else "(non-map)")
    networks = service.get("networks") or {}
    print("  networks:", ", ".join(sorted(networks)) if isinstance(networks, dict) else ", ".join(networks))
    ports = service.get("ports") or []
    clean_ports = []
    for item in ports:
        if isinstance(item, dict):
            clean_ports.append("target=%s published=%s host_ip=%s" % (item.get("target", "none"), item.get("published", "none"), item.get("host_ip", "default")))
        else:
            clean_ports.append("port mapping exists (details hidden)")
    print("  port mappings:", " | ".join(clean_ports) if clean_ports else "(none)")
    mounts = service.get("volumes") or []
    clean_mounts = []
    for item in mounts:
        if isinstance(item, dict):
            clean_mounts.append("%s -> %s" % (item.get("type", "unknown"), item.get("target", "unknown")))
        else:
            clean_mounts.append("mount defined (source hidden)")
    print("  volume mounts (sources hidden):", " | ".join(clean_mounts) if clean_mounts else "(none)")
    print("  healthcheck defined:", bool(service.get("healthcheck")))
    print("  secrets declared:", bool(service.get("secrets")))
    print()
print("TOP-LEVEL volume names:", ", ".join(sorted(obj.get("volumes") or {})) or "(none)")
print("TOP-LEVEL network names:", ", ".join(sorted(obj.get("networks") or {})) or "(none)")
' ; then
  echo "SANITIZED COMPOSE INVENTORY COMPLETE."
else
  echo "Could not safely parse the archived Compose; no credentials were printed." >&2
  echo "Do not paste .env or full compose config into chat." >&2
  exit 1
fi

echo
echo "=== END — NO SERVICES OR DOCKER RESOURCES WERE MODIFIED ==="

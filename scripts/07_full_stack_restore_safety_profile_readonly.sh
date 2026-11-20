#!/usr/bin/env bash
# ILUMA CITY / Phase 1 — local read-only preparation for full-stack restore.
# No Docker containers, networks, volumes, images, or production services touched.
# No raw source lines, environment values, passwords, tokens, hostnames or emails printed.
set -Eeuo pipefail
umask 077

lab="${1:-$HOME/iluma-finance-recovery/restore-lab}"
project="$lab/opt/iluma-finance"
compose="$project/docker-compose.yml"
[[ -f "$lab/.ILUMA_CITY_RESTORE_LAB" ]] || {
  echo "Verified restore lab missing. Run scripts/04_verify_extract_offhost.sh first." >&2; exit 1;
}
[[ -f "$compose" && -f "$project/.env" ]] || {
  echo "Archived Finance Compose or environment file missing; aborting." >&2; exit 1;
}
for tool in docker python3; do
  command -v "$tool" >/dev/null 2>&1 || { echo "Missing tool: $tool" >&2; exit 1; }
done

echo "=== ILUMA CITY / FULL-STACK RESTORE SAFETY PROFILE (READ ONLY) ==="
echo "Target: local, decrypted restore-lab ONLY"
echo "No services will be started; no local/remote Docker daemon modifications."
echo

# Consume the rendered Docker Compose configuration entirely within Python.
# Environment VALUES never reach terminal output, logs, chat or GitHub.
if docker compose --project-directory "$project" \
    --env-file "$project/.env" --file "$compose" \
    config --format json 2>/dev/null | \
    python3 -c '
import json, sys, os, pathlib, re
try:
    obj = json.load(sys.stdin)
except (ValueError, OSError):
    sys.exit("Cannot safely parse archived Compose JSON.")
services = obj.get("services", {})
if not isinstance(services, dict) or not services:
    sys.exit("No services in archived Compose JSON.")

print("=== SERVICE EXECUTION READINESS ===")
for name in sorted(services):
    s = services[name]
    build = s.get("build")
    if isinstance(build, dict):
        build_ctx = build.get("context")
        build_present = isinstance(build_ctx, str) and os.path.isdir(build_ctx)
        dockerfile = build.get("dockerfile") or "Dockerfile"
        dockerfile_path = dockerfile if os.path.isabs(dockerfile) else os.path.join(build_ctx or "", dockerfile)
        dockerfile_present = os.path.isfile(dockerfile_path)
    else:
        build_present = dockerfile_present = False
    print("SERVICE:", name)
    print("  build_context_exists:", build_present)
    print("  build_dockerfile_exists:", dockerfile_present)
    print("  image_configured:", bool(s.get("image")))
    print("  custom_command:", bool(s.get("command")))
    print("  custom_entrypoint:", bool(s.get("entrypoint")))
    print("  explicitly_named_container:", bool(s.get("container_name")))
    print("  published_ports:", bool(s.get("ports")))
    print("  healthcheck_configured:", bool(s.get("healthcheck")))
    env = s.get("environment") or {}
    if isinstance(env, list):
        env = {str(x).split("=", 1)[0]: "" for x in env}
    for key in ("KC_HOSTNAME","KC_DB_URL","KEYCLOAK_ISSUER","KEYCLOAK_SERVER_URL",
                "VITE_API_BASE_URL","VITE_KEYCLOAK_URL","BACKEND_CORS_ORIGINS",
                "APP_DOMAIN","API_DOMAIN","AUTH_DOMAIN"):
        if key not in env:
            continue
        val = str(env[key] or "")
        if not val:
            grade = "empty"
        elif re.search(r"(localhost|127\.0\.0\.1|::1)", val, re.I):
            grade = "localhost_or_loopback"
        elif re.search(r"(finance-postgres|keycloak-postgres|keycloak|finance-backend|finance-frontend)(:|/|\\b)", val, re.I):
            grade = "docker_service_reference"
        else:
            grade = "nonlocal_address_or_unresolved_value"
        print("  URL_OR_DOMAIN_KEY:", key, "=", grade)
    for key in ("SMTP_HOST", "SMTP_USERNAME", "SMTP_PASSWORD",
                "SMTP_FROM_EMAIL", "KEYCLOAK_ADMIN_PASSWORD", "DATABASE_URL"):
        if key in env and str(env[key] or ""):
            print("  SENSITIVE_INTEGRATION_PRESENT:", key)
    if s.get("ports"):
        print("  WARNING: original published ports must be removed for offline restore")
    print()

print("=== ARCHIVED FILE STRUCTURE (FLAGS ONLY) ===")
p = pathlib.Path(sys.argv[1])
for rel in ("backend/Dockerfile", "frontend/Dockerfile",
            "frontend/package.json", "backend/app/main.py",
            "frontend/src/auth/keycloak.js", "frontend/src/auth/AuthProvider.jsx",
            "keycloak/themes", "nginx"):
    f = p / rel
    print(rel + ":", "present" if f.exists() else "missing")

print("=== FRONTEND COMPILE-TIME CONFIG SIGNALS ===")
src = p / "frontend/src"
flags = {k: 0 for k in ("VITE_API_BASE_URL", "VITE_KEYCLOAK_URL",
                        "VITE_KEYCLOAK_REALM", "import.meta.env", "keycloak")}
nfiles = 0
if src.is_dir():
    for f in src.rglob("*"):
        if f.is_file() and f.suffix in (".js", ".jsx", ".ts", ".tsx") and f.stat().st_size < 2_000_000:
            nfiles += 1
            data = f.read_text(encoding="utf-8", errors="replace")
            for k in flags:
                flags[k] += int(k in data)
print("frontend_source_files_scanned:", nfiles)
for k in flags:
    print("source_files_referring_to_" + k.replace(".", "_") + ":", flags[k])
print()
print("=== SAFETY GATE ===")
print("Do not reuse archived Compose, live .env or original host addresses.")
print("Next isolated lab must disable outbound egress/SMTP and use new DB volumes.")
print("Full-stack login is NOT tested by this inventory.")
' "$project"; then
  echo "READ-ONLY FULL-STACK SAFETY PROFILE COMPLETE."
else
  echo "Safety-profile parsing failed. Do not paste unredacted Compose or .env." >&2
  exit 1
fi

echo "=== END — NO DOCKER STATE OR PRODUCTION SERVICES CHANGED ==="

#!/usr/bin/env bash
# ILUMA CITY — targeted Finance and Keycloak dependency audit (READ ONLY).
# Does not stop/restart containers, read secret values, change files, or create backups.
set -Eeuo pipefail

finance_dir="/opt/iluma-finance"
printf '\n=== ILUMA CITY / FINANCE DEPENDENCY AUDIT (READ ONLY) ===\n'
date -u

printf '\n=== COMPOSE SERVICE NAMES ===\n'
if [[ -f "$finance_dir/docker-compose.yml" ]]; then
  docker compose -f "$finance_dir/docker-compose.yml" config --services 2>/dev/null || true
  printf '\n=== COMPOSE VOLUME NAMES ===\n'
  docker compose -f "$finance_dir/docker-compose.yml" config --volumes 2>/dev/null || true
  printf '\n=== COMPOSE NETWORK NAMES ===\n'
  docker compose -f "$finance_dir/docker-compose.yml" config --networks 2>/dev/null || true
else
  echo "Compose file not found."
fi

printf '\n=== CONTAINER IMAGE, MOUNT PATHS, AND NETWORK NAMES ===\n'
for name in finance-frontend finance-backend finance-postgres keycloak keycloak-postgres iradios-web iradios-app-backend wg-easy; do
  if docker container inspect "$name" >/dev/null 2>&1; then
    docker inspect --format '{{.Name}} | image={{.Config.Image}} | mounts={{range .Mounts}}[{{.Type}} {{.Source}} -> {{.Destination}}]{{end}} | networks={{range $network, $details := .NetworkSettings.Networks}}{{$network}} {{end}}' "$name" || true
  fi
done

printf '\n=== FINANCE / KEYCLOAK RELEVANT ENVIRONMENT **KEY NAMES ONLY** ===\n'
# Python parses Docker JSON and discards secret VALUES before printing anything.
if command -v python3 >/dev/null 2>&1; then
  for name in finance-frontend finance-backend keycloak; do
    if docker container inspect "$name" >/dev/null 2>&1; then
      echo "[$name]"
      docker inspect "$name" | python3 -c 'import json,re,sys; x=json.load(sys.stdin)[0]; keys=sorted({s.split("=",1)[0] for s in x.get("Config",{}).get("Env",[]) if "=" in s}); print("\n".join(k for k in keys if re.search(r"AUTH|KEYCLOAK|OIDC|OAUTH|SSO|JWT|DATABASE|POSTGRES|DB_",k,re.I)) or "(none matching)")'
    fi
  done
else
  echo "Python 3 not found: env-key review omitted (secret values intentionally never printed)."
fi

printf '\n=== SOURCE FILENAMES MENTIONING AUTH/KEYCLOAK (NO MATCHING LINES) ===\n'
if [[ -d "$finance_dir" ]]; then
  find "$finance_dir/backend" "$finance_dir/frontend" "$finance_dir/nginx" -maxdepth 6 -type f \( \
    -name '*.py' -o -name '*.ts' -o -name '*.tsx' -o -name '*.js' -o -name '*.jsx' \
    -o -name '*.json' -o -name '*.conf' -o -name '*.yaml' -o -name '*.yml' \
  \) -not -path '*/node_modules/*' -not -path '*/.next/*' -not -path '*/dist/*' \
  -print0 2>/dev/null | xargs -0 -r grep -iIlE 'keycloak|openid|oidc|oauth2?|auth[_-]?server' | head -n 35 || true
fi

printf '\n=== EXISTING BACKUP FOLDER SIZES (NOT PROOF OF VALID BACKUP) ===\n'
du -sh "$finance_dir/backups" /opt/iluma-finance-legacy-backup 2>/dev/null || true
printf '\n=== GIT WORKTREE REVISION (NO REMOTES OR CREDENTIALS) ===\n'
git -C "$finance_dir" rev-parse --short HEAD 2>/dev/null || true
git -C "$finance_dir" status --short 2>/dev/null | head -n 30 || true

printf '\n=== LIVE SWAP / CPU / IO SAMPLE ===\n'
vmstat 1 5 || true
printf '\n=== MEMORY PRESSURE ===\n'
cat /proc/pressure/memory 2>/dev/null || true
printf '\n=== END — NOTHING MODIFIED ===\n'

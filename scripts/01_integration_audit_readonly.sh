#!/usr/bin/env bash
# ILUMA CITY — read-only integration readiness checks.
# No credentials are read or printed. No services/configurations are modified.
set -Eeuo pipefail
export LC_ALL=C

CITY_DIR="${CITY_DIR:-/opt/iluma-city-private}"

section() { printf '\n=== %s ===\n' "$1"; }
http_status() {
  local label="$1" url="$2" status
  status="$(curl --silent --show-error --max-time 8 --connect-timeout 3 \
    --output /dev/null --write-out '%{http_code}' "$url" 2>/dev/null)" || status="unreachable"
  printf '%s: %s\n' "$label" "$status"
}

printf 'ILUMA CITY integration readiness (read-only)\n'
date -u '+UTC: %Y-%m-%dT%H:%M:%SZ'

section 'CITY checkout'
if [[ -d "$CITY_DIR/.git" ]] && command -v git >/dev/null 2>&1; then
  printf 'Checkout detected at: %s\n' "$CITY_DIR"
  git -C "$CITY_DIR" rev-parse --short HEAD 2>/dev/null || true
  git -C "$CITY_DIR" status --short 2>/dev/null || true
else
  printf 'No Git checkout detected at %s (set CITY_DIR if needed)\n' "$CITY_DIR"
fi

section 'Relevant running containers (names / states / ports only)'
if command -v docker >/dev/null 2>&1; then
  docker ps --format '{{.Names}} | {{.Status}} | {{.Ports}}' 2>/dev/null \
    | grep -Ei 'city|backstage|finance|keycloak' || true
else
  echo 'docker command unavailable'
fi

section 'Nginx syntax check'
if command -v nginx >/dev/null 2>&1; then
  if nginx -t >/dev/null 2>&1; then echo 'PASS'; else echo 'NOT VERIFIED (permissions or syntax)'; fi
else
  echo 'nginx command unavailable'
fi

section 'HTTP reachability (status code only; no auth credentials)'
if command -v curl >/dev/null 2>&1; then
  http_status 'CITY local preview /api/health' 'http://127.0.0.1:3006/api/health'
  http_status 'CITY HTTPS /api/health' 'https://city.iluma.gr/api/health'
  http_status 'BackStage HTTPS /api/health' 'https://backstage.iluma.gr/api/health'
else
  echo 'curl command unavailable'
fi

section 'How to interpret'
echo 'CITY HTTPS 401 can be expected when Nginx Basic Auth is enabled.'
echo 'Local CITY 200 with mode=preview does NOT prove database/auth/integrations exist.'
echo 'BackStage 200/401 only proves HTTP reachability, not API integration privileges.'
echo 'Do NOT paste .env, access tokens, passwords, full Nginx config, or database dumps.'
echo 'END: no application configuration or data changes requested.'

#!/usr/bin/env bash
# ILUMA CITY — Finance backup sizing & dependency inventory
# READ ONLY. Does NOT create dumps, backups, or modify running services.
set -Eeuo pipefail

echo "=== ILUMA FINANCE BACKUP PREFLIGHT (READ ONLY) ==="
date -u

echo
echo "=== AVAILABLE CAPACITY ==="
df -h / /opt
free -h

echo
echo "=== EXISTING SOURCE AND CONFIG DIRECTORY SIZES ==="
for dir in   /opt/iluma-finance/backend   /opt/iluma-finance/frontend   /opt/iluma-finance/keycloak   /opt/iluma-finance/nginx   /opt/iluma-finance/backups   /opt/iluma-finance-legacy-backup
do
  if [ -d "$dir" ]; then du -sh "$dir" 2>/dev/null || true; fi
done

echo
echo "=== POSTGRESQL VOLUME SIZES (FILESYSTEM ONLY; NOT A DATABASE BACKUP) ==="
for name in   iluma-finance_iluma_finance_pgdata   iluma-finance_keycloak_postgres_data
do
  path="$(docker volume inspect -f '{{.Mountpoint}}' "$name" 2>/dev/null || true)"
  if [ -n "$path" ] && [ -d "$path" ]; then
    du -sh "$path" 2>/dev/null || true
  else
    echo "Volume missing or inaccessible: $name"
  fi
done

echo
echo "=== DATABASE SIZE ESTIMATES (READ ONLY SQL; NO RECORD CONTENT) ==="
for container in finance-postgres keycloak-postgres; do
  echo "[$container]"
  if docker container inspect "$container" >/dev/null 2>&1; then
    docker exec "$container" sh -c '
      psql -X -A -t -U "$POSTGRES_USER" -d "$POSTGRES_DB"         -c "SELECT datname, pg_size_pretty(pg_database_size(datname)) FROM pg_database WHERE datallowconn AND NOT datistemplate ORDER BY datname"
    ' 2>&1 || echo "Could not query sizes; confirm PostgreSQL access separately."
  else
    echo "Container not found."
  fi
done

echo
echo "=== IMAGE IDENTITIES (NO ENVIRONMENT SECRETS) ==="
for container in finance-frontend finance-backend finance-postgres keycloak keycloak-postgres; do
  if docker container inspect "$container" >/dev/null 2>&1; then
    docker inspect -f '{{.Name}} | image={{.Config.Image}} | image-id={{.Image}}' "$container"
  fi
done

echo
echo "=== PORTS, TO CHECK SERVICE REACHABILITY ==="
docker ps --format 'table {{.Names}}\t{{.Ports}}' 2>/dev/null || true

echo
echo "=== POSSIBLE NGINX KEYCLOAK REFERENCES (FILENAMES ONLY) ==="
for folder in /etc/nginx/conf.d /etc/nginx/sites-enabled /opt/iluma-finance/nginx; do
  if [ -d "$folder" ]; then
    grep -rIlE 'keycloak|auth\.mypetty|8081' "$folder" --include='*.conf' 2>/dev/null | head -n 40 || true
  fi
done

echo
echo "=== END — NOTHING MODIFIED ==="

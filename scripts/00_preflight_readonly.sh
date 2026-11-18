#!/usr/bin/env bash
# Read-only audit. Never changes services, containers, volumes or config.
set -Eeuo pipefail
echo '=== ILUMA CITY: READ ONLY PRE-FLIGHT ==='
date -u
printf '\n=== HOST ===\n'; hostnamectl | grep -E 'Static hostname:|Operating System:|Kernel:|Architecture:' || true
printf '\n=== MEMORY ===\n'; free -h
printf '\n=== DISK ===\n'; df -h /opt /var/lib/docker 2>/dev/null || true
printf '\n=== PRESSURE ===\n'; cat /proc/pressure/memory 2>/dev/null || true
printf '\n=== CONTAINERS ===\n'; docker ps --format 'table {{.Names}}\t{{.Image}}\t{{.Status}}\t{{.Ports}}' 2>/dev/null || true
printf '\n=== CONTAINER RESOURCES ===\n'; docker stats --no-stream --format 'table {{.Name}}\t{{.MemUsage}}\t{{.CPUPerc}}' 2>/dev/null || true
printf '\n=== COMPOSE PROJECTS ===\n'; docker compose ls 2>/dev/null || true
printf '\n=== FINANCE & KEYCLOAK MOUNTS (NO ENV VALUES) ===\n'
for c in finance-frontend finance-backend finance-postgres keycloak keycloak-postgres; do
 if docker container inspect "$c" >/dev/null 2>&1; then
  docker inspect -f '{{.Name}} image={{.Config.Image}} project={{index .Config.Labels "com.docker.compose.project"}} {{range .Mounts}} mount={{.Type}}:{{.Source}}->{{.Destination}}{{end}}' "$c" || true
 else echo "not found: $c"; fi
done
printf '\n=== PROCESS MEMORY ===\n'; ps -eo comm,rss,%mem,%cpu --sort=-rss | head -n 16 || true
printf '\n=== LISTEN PORTS ===\n'; ss -lntp 2>/dev/null | head -n 45 || true
printf '\n=== FINANCE PROJECT FILE NAMES ===\n'
find /opt/iluma-finance -maxdepth 3 -type f \( -name 'compose*.yml' -o -name 'compose*.yaml' -o -name 'docker-compose*.yml' -o -name 'Dockerfile' -o -name 'README*' \) -print 2>/dev/null || true
printf '\nEND — NOTHING MODIFIED\n'

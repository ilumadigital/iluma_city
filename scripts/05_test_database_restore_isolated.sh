#!/usr/bin/env bash
# ILUMA CITY Phase 1 — isolated, disposable DB-only restore test on LOCAL workstation.
# Runs two temporary PostgreSQL 16 containers with --network none and NO published ports.
# Does not run Finance or Keycloak apps; does not touch the production Hetzner server.
set -Eeuo pipefail
umask 077

lab="${1:-$HOME/iluma-finance-recovery/restore-lab}"
[[ -f "$lab/.ILUMA_CITY_RESTORE_LAB" ]] || {
  echo "Verified restore lab is missing. First run scripts/04_verify_extract_offhost.sh." >&2; exit 1;
}
for command_name in docker date; do
  command -v "$command_name" >/dev/null || { echo "Missing: $command_name" >&2; exit 1; }
done
docker info >/dev/null 2>&1 || { echo "Local Docker daemon unavailable." >&2; exit 1; }

# Prevent accidental use of Docker against a remote machine.
if [[ -n "${DOCKER_HOST:-}" && "${DOCKER_HOST}" != unix://* ]]; then
  echo "DOCKER_HOST points to a non-local endpoint. Aborting." >&2; exit 1;
fi
docker_endpoint="$(docker context inspect "$(docker context show)" --format '{{.Endpoints.docker.Host}}' 2>/dev/null || true)"
if [[ "$docker_endpoint" != unix://* ]]; then
  echo "Docker context does not use a local Unix socket ($docker_endpoint). Aborting." >&2
  exit 1
fi

fin_dump="$lab/sql/finance-postgres-iluma_finance.dump"
kc_dump="$lab/sql/keycloak-postgres-keycloak_db.dump"
[[ -s "$fin_dump" && -s "$kc_dump" ]] || { echo "Finance or Keycloak dump missing." >&2; exit 1; }

stamp="$(date -u +%Y%m%d%H%M%S)-$$"
fin_container="iluma-city-recovery-fin-$stamp"
kc_container="iluma-city-recovery-kc-$stamp"
fin_volume="iluma_city_recovery_fin_$stamp"
kc_volume="iluma_city_recovery_kc_$stamp"
created_containers=()
created_volumes=()
cleanup() {
  local code=$?
  trap - EXIT
  echo "Cleaning ONLY containers/volumes created by this restore test..."
  for item in "${created_containers[@]}"; do docker rm -f "$item" >/dev/null 2>&1 || true; done
  for item in "${created_volumes[@]}"; do docker volume rm "$item" >/dev/null 2>&1 || true; done
  if (( code != 0 )); then echo "DB RESTORE TEST FAILED. No production data/services were changed." >&2; fi
  exit "$code"
}
trap cleanup EXIT

echo "[1/5] Verify local Docker target and reserve test resources..."
echo "Docker engine: $(docker info --format '{{.Name}}')"
echo "Network mode: none (no host ports; no Internet access inside test containers)"
for item in "$fin_container" "$kc_container"; do
  if docker container inspect "$item" >/dev/null 2>&1; then
    echo "Container name already taken: $item" >&2; exit 1
  fi
done
for item in "$fin_volume" "$kc_volume"; do
  if docker volume inspect "$item" >/dev/null 2>&1; then
    echo "Volume name already taken: $item" >&2; exit 1
  fi
done

echo "[2/5] Create temporary, labeled PostgreSQL data volumes..."
docker volume create --label iluma.city.restore-test=true "$fin_volume" >/dev/null
created_volumes+=("$fin_volume")
docker volume create --label iluma.city.restore-test=true "$kc_volume" >/dev/null
created_volumes+=("$kc_volume")

echo "[3/5] Start two isolated PostgreSQL 16 containers..."
# Trust auth is acceptable ONLY in this disposable lab: --network none, no -p.
# It MUST NOT be copied to an online or production Compose configuration.
created_containers+=("$fin_container")
docker run --detach --pull=missing --name "$fin_container" \
  --label iluma.city.restore-test=true --network none \
  -e POSTGRES_HOST_AUTH_METHOD=trust \
  --mount "type=volume,source=$fin_volume,target=/var/lib/postgresql/data" \
  postgres:16 >/dev/null
created_containers+=("$kc_container")
docker run --detach --pull=missing --name "$kc_container" \
  --label iluma.city.restore-test=true --network none \
  -e POSTGRES_HOST_AUTH_METHOD=trust \
  --mount "type=volume,source=$kc_volume,target=/var/lib/postgresql/data" \
  postgres:16 >/dev/null

wait_ready() {
  local container="$1"
  for (( retry=0; retry<60; retry++ )); do
    if docker exec "$container" pg_isready -U postgres >/dev/null 2>&1; then return 0; fi
    sleep 1
  done
  echo "PostgreSQL did not become ready: $container" >&2
  return 1
}
wait_ready "$fin_container"
wait_ready "$kc_container"

echo "[4/5] Restore both application DB dumps (schema AND data)..."
restore_one() {
  local container="$1" dbname="$2" dump="$3"
  echo "  $dbname: create empty isolated database..."
  docker exec "$container" createdb -U postgres --template=template0 "$dbname"
  echo "  $dbname: pg_restore --exit-on-error --no-owner --no-acl..."
  docker exec -i "$container" pg_restore -U postgres --dbname="$dbname" \
    --no-owner --no-acl --exit-on-error --single-transaction < "$dump"
  local table_count
  table_count="$(docker exec "$container" psql -U postgres -d "$dbname" -Atq \
    -c "SELECT count(*) FROM pg_catalog.pg_tables WHERE schemaname NOT IN ('pg_catalog','information_schema');")"
  if [[ ! "$table_count" =~ ^[0-9]+$ || "$table_count" -le 0 ]]; then
    echo "Restore has no user tables: $dbname" >&2; return 1
  fi
  echo "  $dbname: $table_count tables restored; no rows or credentials printed."
}
restore_one "$fin_container" iluma_finance "$fin_dump"
restore_one "$kc_container" keycloak_db "$kc_dump"

echo "[5/5] Both database restores completed without SQL errors."
echo "DB RESTORE TEST PASS — Finance + Keycloak PostgreSQL archives."
echo "This proves ONLY the isolated SQL restore, not application login/operation."
echo "The temporary containers and named volumes will now be automatically removed."

#!/usr/bin/env bash
# Run from the approved release workflow or against the synthetic CI service.
set -Eeuo pipefail
umask 077
case "$1" in
  production)
    [[ $# = 1 && "$(id -u)" = 0 ]]
    source_id=iluma-city-private-db-1
    db=iluma_city
    user=city_user
    root=/root/iluma-city-db-backups
    install -d -m 700 "$root"
    ;;
  ci)
    [[ $# = 3 && "$2" =~ ^[a-f0-9]{12,64}$ && -d "$3" ]]
    source_id=$2
    db=iluma_city_test
    user=postgres
    root=$3
    ;;
  *) exit 2 ;;
esac
image=$(docker inspect --type container --format '{{.Image}}' "$source_id")
[[ "$image" =~ ^sha256:[a-f0-9]{64}$ ]]
query_source() {
  docker exec "$source_id" psql -X -v ON_ERROR_STOP=1 -Atq -U "$user" -d "$db" -c "$1"
}
[[ "$(query_source "SELECT current_database()")" = "$db" ]]
[[ "$(query_source "SELECT to_regclass('city_crm.financial_payments') IS NOT NULL")" = t ]]
run=$(mktemp -d "$root/city_$(date -u +%Y%m%dT%H%M%SZ)_XXXXXX")
scratch=''
cleanup(){
  if [[ -n "$scratch" ]]; then
    docker rm -fv "$scratch" >/dev/null || { echo 'Temporary recovery container requires operator cleanup.' >&2; exit 1; }
  fi
}
trap cleanup EXIT
trap 'exit 1' INT TERM HUP
echo 'Creating a private snapshot.'
docker exec "$source_id" pg_dump -U "$user" -d "$db" -Fc > "$run/snapshot.partial"
test -s "$run/snapshot.partial"
docker exec -i "$source_id" pg_restore --list < "$run/snapshot.partial" >/dev/null
mv "$run/snapshot.partial" "$run/city.dump"
(cd "$run" && sha256sum city.dump > SHA256SUMS && sha256sum --check --status SHA256SUMS)

# Use the exact source image with a new anonymous volume, no bind mounts, ports or application.
# The restore target is always a newly created container ID, never a caller-provided database.
scratch=$(docker run --detach --network none --log-driver none --label iluma.city.restore-drill=true \
  -e POSTGRES_PASSWORD="$(openssl rand -hex 32)" -e POSTGRES_DB=city_restore_check \
  "$image" postgres -c listen_addresses='')
[[ "$scratch" =~ ^[a-f0-9]{64}$ && "$scratch" != "$source_id" ]]
query_restored(){
  docker exec "$scratch" psql -X -v ON_ERROR_STOP=1 -Atq -U postgres -d city_restore_check -c "$1"
}
# The entrypoint starts a short-lived initialization server before it execs postgres.
for attempt in {1..90}; do
  if docker exec "$scratch" sh -ec 'test "$(cat /proc/1/comm)" = postgres && pg_isready -q -U postgres -d city_restore_check'; then break; fi
  sleep 1
done
[[ "$(query_restored "SELECT current_database()")" = city_restore_check ]]
query_restored "CREATE ROLE city_user NOLOGIN; CREATE ROLE city_team_operator NOLOGIN;
  CREATE ROLE city_crm_runtime NOLOGIN; CREATE ROLE city_auth_runtime NOLOGIN;
  CREATE ROLE city_auth_app NOLOGIN; CREATE ROLE city_crm_app NOLOGIN;
  GRANT city_auth_runtime TO city_auth_app; GRANT city_crm_runtime TO city_crm_app;"
echo 'Restoring into an isolated PostgreSQL instance.'
if ! docker exec -i "$scratch" pg_restore --exit-on-error --no-owner --single-transaction \
   -U postgres -d city_restore_check < "$run/city.dump" > /dev/null 2>"$run/restore-error.log"; then
  echo 'Restore failed. Inspect the private log on the database host.' >&2
  exit 1
fi
# Check restored privileges and tenant filtering, without printing records or counts.
[[ "$(query_restored "SELECT count(*)=5 AND bool_and(relrowsecurity AND relforcerowsecurity AND
  has_table_privilege('city_crm_app',oid,'SELECT') AND NOT has_table_privilege('city_crm_app',oid,'DELETE'))
  FROM pg_class WHERE relnamespace='city_crm'::regnamespace
  AND relname IN ('members','clients','financial_payments','financial_allocations','financial_agreements')")" = t ]]
[[ "$(query_restored "SET ROLE city_crm_app; SELECT NOT EXISTS(SELECT 1 FROM city_crm.financial_payments)
 AND NOT EXISTS(SELECT 1 FROM city_crm.clients)")" = t ]]
if [[ "$db" = iluma_city_test ]]; then
  # The CI database has no concurrent writers. Compare six groups of synthetic records.
  fingerprint="SELECT (SELECT count(*) FROM city_crm.clients),(SELECT count(*) FROM city_crm.leads),
  (SELECT count(*) FROM city_crm.financial_agreements),(SELECT count(*) FROM city_crm.financial_payments),
  (SELECT sum(amount_cents) FROM city_crm.financial_allocations),(SELECT count(*) FROM city_crm.work_items)"
  expected=$(query_source "$fingerprint")
  [[ -n "$expected" && "$(query_restored "$fingerprint")" = "$expected" ]]
else
  [[ "$(query_restored "SELECT to_regclass('public.user') IS NOT NULL AND to_regclass('public.session') IS NOT NULL")" = t ]]
fi
(cd "$run" && sha256sum --check --status SHA256SUMS)
cleanup
scratch=''
date -u +%FT%TZ > "$run/RESTORE_VERIFIED"
echo "Verified snapshot and removed isolated instance. Snapshot ID $(basename "$run")"

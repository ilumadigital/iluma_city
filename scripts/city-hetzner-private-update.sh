#!/usr/bin/env bash
# ILUMA CITY private staging update, preserves old image and DB.
set -Eeuo pipefail
umask 077
die() { printf 'STOP: %s\n' "$*" >&2; exit 1; }
[[ "$EUID" == 0 && "$(hostname -s)" == iluma-backstage ]] || die "Unexpected host/user."
[[ "$#" == 1 && "$1" =~ ^[a-f0-9]{12}$ ]] || die "Expected 12-digit source Git SHA."
newtag="$1"
cd /opt/iluma-city-private || die "CITY staging directory missing."
[[ -f .env && ! -L .env ]] || die "CITY environment file missing/unsafe."
oldtag="$(sed -n 's/^CITY_IMAGE_TAG=//p' .env)"
[[ "$oldtag" =~ ^[a-f0-9]{12}$ && "$oldtag" != "$newtag" ]] || die "Unexpected current image tag."
docker image inspect "iluma-city-app:$oldtag" >/dev/null || die "Old rollback image missing."
docker image inspect "iluma-city-app:$newtag" >/dev/null || die "New app image missing."
docker image inspect "iluma-city-tools:$newtag" >/dev/null || die "New tools image missing."
docker compose --env-file .env -f compose.city-hetzner-private.yaml config --quiet
# A public HTTPS Nginx gate was installed separately: never deploy a private app
# whose running and intended Better Auth origins still point at loopback.
origin="$(docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' iluma-city-private-app-1 |
  sed -n 's/^BETTER_AUTH_URL=//p')"
[[ "$origin" == "https://city.iluma.gr" ]] ||
  die "Current CITY Better Auth origin is not https://city.iluma.gr; STOP."
configured_origin="$(docker compose --env-file .env -f compose.city-hetzner-private.yaml config --format json |
  python3 -c 'import json,sys; x=json.load(sys.stdin); print(x["services"]["app"]["environment"].get("BETTER_AUTH_URL", ""))')"
[[ "$configured_origin" == "https://city.iluma.gr" ]] ||
  die "Remote CITY Compose would revert HTTPS origin; STOP."
gate="$(curl --silent --show-error --output /dev/null --write-out '%{http_code}' --noproxy '*' --max-time 10 --resolve city.iluma.gr:443:127.0.0.1 https://city.iluma.gr/login)"
[[ "$gate" == "401" ]] ||
  die "CITY HTTPS Basic Authentication gate must return 401; STOP."
[[ "$(docker inspect -f '{{.State.Health.Status}}' iluma-city-private-db-1)" == healthy ]] || die "DB unhealthy."
[[ "$(docker inspect -f '{{.State.Health.Status}}' iluma-city-private-app-1)" == healthy ]] || die "Existing app unhealthy."
free_kb="$(awk '/^MemAvailable:/ {print $2}' /proc/meminfo)"
[[ "$free_kb" =~ ^[0-9]+$ && "$free_kb" -ge 800000 ]] || die "Less than 800 MB RAM free."
disk_kb="$(df -Pk /opt/iluma-city-private | awk 'NR==2 {print $4}')"
[[ "$disk_kb" =~ ^[0-9]+$ && "$disk_kb" -ge 3000000 ]] || die "Less than 3 GB disk free."
printf 'CITY STAGING ONLY: %s -> %s\nExisting admin and TOTP retained.\n' "$oldtag" "$newtag"
read -r -p 'Type CITY-LEADS-DEPLOY to proceed: ' confirmed
[[ "$confirmed" == CITY-LEADS-DEPLOY ]] || die "Cancelled. No running services changed."
install -d -m 700 /root/city-upgrade-backups
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
backup="/root/city-upgrade-backups/city-before-leads-$stamp.dump"
docker compose --env-file .env -f compose.city-hetzner-private.yaml exec -T db \
  pg_dump -U city_user -d iluma_city -Fc > "$backup.pending" || die "CITY backup failed."
[[ -s "$backup.pending" ]] || die "CITY backup was empty."
mv "$backup.pending" "$backup"
chmod 600 "$backup"
sha256sum "$backup" > "$backup.sha256"
sha256sum -c "$backup.sha256" >/dev/null || die "Backup hash failed."
printf 'Root-only CITY pg_dump checkpoint: created and SHA verified.\n'
CITY_IMAGE_TAG="$newtag" docker compose --env-file .env -f compose.city-hetzner-private.yaml \
  --profile setup run --rm tools npm run city:leads:migrate
CITY_IMAGE_TAG="$newtag" docker compose --env-file .env -f compose.city-hetzner-private.yaml \
  --profile setup run --rm tools npm run city:leads:bootstrap -- --email admin@iluma.gr
CITY_IMAGE_TAG="$newtag" docker compose --env-file .env -f compose.city-hetzner-private.yaml \
  --profile setup run --rm tools npm run city:activities:migrate

change_tag() {
  NEW_TAG="$1" python3 - <<'PY'
import os
from pathlib import Path
p=Path("/opt/iluma-city-private/.env")
lines=p.read_text().splitlines(keepends=True)
indexes=[i for i,x in enumerate(lines) if x.startswith("CITY_IMAGE_TAG=")]
if len(indexes)!=1: raise SystemExit("STOP: Unexpected CITY env file.")
lines[indexes[0]]="CITY_IMAGE_TAG="+os.environ["NEW_TAG"]+"\n"
tmp=p.parent/(".env.staging-"+str(os.getpid()))
fd=os.open(tmp,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
with os.fdopen(fd,"w") as f:
    f.writelines(lines)
    f.flush()
    os.fsync(f.fileno())
os.replace(tmp,p)
PY
}
changed=0
success=0
cleanup() {
  code="$?"
  trap - EXIT
  if [[ "$changed" == 1 && "$success" == 0 ]]; then
    printf 'CITY staging failed new image health check. Restoring old app image...\n' >&2
    change_tag "$oldtag" || true
    docker compose --env-file .env -f compose.city-hetzner-private.yaml up -d --no-deps app || true
  fi
  exit "$code"
}
trap cleanup EXIT
changed=1
change_tag "$newtag"
docker compose --env-file .env -f compose.city-hetzner-private.yaml up -d --no-deps app
good=0
for i in $(seq 1 30); do
  status="$(docker inspect -f '{{.State.Health.Status}}' iluma-city-private-app-1 2>/dev/null || true)"
  if [[ "$status" == healthy ]]; then good=1; break; fi
  if [[ "$status" == unhealthy ]]; then break; fi
  sleep 3
done
[[ "$good" == 1 ]] || die "New CITY app not healthy."
[[ "$(docker inspect -f '{{.State.Health.Status}}' iluma-city-private-db-1)" == healthy ]] || die "CITY DB unhealthy after upgrade."
success=1
trap - EXIT
printf 'CITY LEADS PRIVATE STAGING: PASS. Existing admin/2FA preserved.\n'
printf 'Local root-only DB backup (still requires independent offsite encryption): %s\n' "$backup"
printf 'Verify Leads through existing SSH tunnel, use TEST DATA ONLY.\n'

#!/usr/bin/env bash
# Run on Hetzner only AFTER transferring both images and the Compose file.
# Creates a private CITY staging PostgreSQL database; does not touch other stacks.
set -Eeuo pipefail
IFS=$'\n\t'
die() { printf 'STOP: %s\n' "$*" >&2; exit 1; }
[[ "${EUID}" -eq 0 ]] || die "Run as root on the Hetzner host."
[[ "$(hostname -s)" == "iluma-backstage" ]] || die "Unexpected host. No changes."
[[ "$#" -eq 1 && "$1" =~ ^[a-f0-9]{7,40}$ ]] || die "Usage: bash setup.sh <git-commit-short-sha>"
tag="$1"
dir="/opt/iluma-city-private"
[[ -d "$dir" ]] || die "Missing staging directory."
cd "$dir"
[[ -f compose.city-hetzner-private.yaml ]] || die "Missing CITY staging Compose."
command -v docker >/dev/null && docker compose version >/dev/null || die "Docker Compose unavailable."
command -v openssl >/dev/null || die "openssl unavailable."
docker image inspect "iluma-city-app:$tag" >/dev/null || die "CITY app image not loaded."
docker image inspect "iluma-city-tools:$tag" >/dev/null || die "CITY tools image not loaded."
if [[ ! -e .env ]]; then
  [[ ! -L .env ]] || die "Refusing an .env symlink."
  avail_kb="$(awk '/^MemAvailable:/ {print $2}' /proc/meminfo)"
  [[ "$avail_kb" =~ ^[0-9]+$ && "$avail_kb" -ge 1500000 ]] || die "Less than 1.5 GB RAM available; no CITY deployment. Current KB: $avail_kb"
  disk_kb="$(df -Pk "$dir" | awk 'NR==2 {print $4}')"
  [[ "$disk_kb" =~ ^[0-9]+$ && "$disk_kb" -ge 5000000 ]] || die "Less than 5 GB disk free; no CITY deployment."
  if command -v ss >/dev/null && ss -H -ltn '( sport = :3006 )' | grep -q .; then
    die "TCP port 3006 already in use; do not collide with another service."
  fi
  # Atomic, secret-less output; secrets go only into the root-only file.
  (
    umask 077
    dbpass="$(openssl rand -hex 32)"
    authsecret="$(openssl rand -hex 48)"
    printf 'CITY_DB_PASSWORD=%s\nBETTER_AUTH_SECRET=%s\nCITY_IMAGE_TAG=%s\n' "$dbpass" "$authsecret" "$tag" > .env.pending
    chmod 600 .env.pending
    mv -n .env.pending .env
  )
  printf 'Created CITY secrets (root-only), values hidden.\n'
else
  [[ -f .env && ! -L .env ]] || die "Unexpected .env file type."
  chmod 600 .env
  grep -qx "CITY_IMAGE_TAG=$tag" .env || die "Existing CITY stage uses a different image tag; not overwriting."
  printf 'Reusing existing CITY secrets.\n'
fi
docker compose --env-file .env -f compose.city-hetzner-private.yaml config --quiet
printf 'Starting ONLY new isolated CITY PostgreSQL (app not started yet)...\n'
docker compose --env-file .env -f compose.city-hetzner-private.yaml up -d db
docker compose --env-file .env -f compose.city-hetzner-private.yaml ps db
printf '\nCITY POSTGRES STAGING PREPARED. Do not publish ports or copy secrets.\n'
printf 'Next command on Hetzner: cd /opt/iluma-city-private && docker compose --env-file .env -f compose.city-hetzner-private.yaml --profile setup run --rm tools npm run auth:migrate\n'

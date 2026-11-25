#!/usr/bin/env bash
# Run on GIANNIS-WS ONLY (after git pull --ff-only).
# Builds both CITY images locally and sends them to the existing Hetzner host.
# Remote setup has strict hostname, RAM, disk, Docker and port checks.
set -Eeuo pipefail
die() { printf 'STOP: %s\n' "$*" >&2; exit 1; }
root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"
[[ "$(git branch --show-current)" == "feat/city-auth-totp" ]] || die "Wrong Git branch."
git diff --quiet && git diff --cached --quiet || die "Tracked local changes exist; review before building."
[[ -f compose.city-hetzner-private.yaml && -f Dockerfile.city-tools ]] || die "Missing CITY deployment files. Run git pull --ff-only."
command -v docker >/dev/null || die "Docker missing on GIANNIS-WS."
command -v ssh >/dev/null && command -v scp >/dev/null || die "SSH/SCP missing."
tag="$(git rev-parse --short=12 HEAD)"
[[ "$tag" =~ ^[a-f0-9]{12}$ ]] || die "Invalid Git SHA."
host="root@46.225.189.28"
printf 'CITY source SHA: %s\nBuilding images on GIANNIS-WS, NOT on the production Hetzner...\n' "$tag"
docker build -t "iluma-city-app:$tag" .
docker build -f Dockerfile.city-tools -t "iluma-city-tools:$tag" .
printf 'Transferring verified Git SHA image pair; no .env secrets transferred...\n'
docker save "iluma-city-app:$tag" "iluma-city-tools:$tag" | ssh "$host" 'docker load'
scp compose.city-hetzner-private.yaml scripts/city-hetzner-private-setup.sh "$host:/root/"
printf 'Installing ONLY the independent CITY staging PostgreSQL after remote preflight...\n'
ssh "$host" "install -d -m 700 /opt/iluma-city-private && install -m 600 /root/compose.city-hetzner-private.yaml /opt/iluma-city-private/compose.city-hetzner-private.yaml && install -m 700 /root/city-hetzner-private-setup.sh /opt/iluma-city-private/setup.sh && bash /opt/iluma-city-private/setup.sh '$tag'"
printf '\nDone: isolated CITY database staged on Hetzner. App and first admin are NOT started yet.\n'

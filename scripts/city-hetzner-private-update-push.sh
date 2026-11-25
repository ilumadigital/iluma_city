#!/usr/bin/env bash
# Run on GIANNIS-WS only; builds the committed CITY Leads branch locally.
set -Eeuo pipefail
die() { printf 'STOP: %s\n' "$*" >&2; exit 1; }
root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root"
[[ "$(git branch --show-current)" == feat/city-leads-persistence ]] || die "Wrong branch."
command -v docker >/dev/null && command -v ssh >/dev/null && command -v scp >/dev/null || die "Docker/SSH/SCP missing."
tag="$(git rev-parse --short=12 HEAD)"
[[ "$tag" =~ ^[a-f0-9]{12}$ ]] || die "Bad source SHA."
tmp="$(mktemp -d)"
trap 'rm -rf -- "$tmp"' EXIT
git archive HEAD | tar -xf - -C "$tmp"
printf 'Building clean committed CITY sources %s on GIANNIS-WS...\n' "$tag"
docker build -t "iluma-city-app:$tag" "$tmp"
docker build -f "$tmp/Dockerfile.city-tools" -t "iluma-city-tools:$tag" "$tmp"
host=root@46.225.189.28
printf 'Sending only Docker images and private staging updater; no secrets.\n'
docker save "iluma-city-app:$tag" "iluma-city-tools:$tag" | ssh "$host" docker load
scp "$tmp/scripts/city-hetzner-private-update.sh" "$host:/root/city-hetzner-private-update.sh"
printf 'Running remote preflight (requires CITY-LEADS-DEPLOY confirmation before changes).\n'
ssh -tt "$host" "install -m 700 /root/city-hetzner-private-update.sh /opt/iluma-city-private/update.sh && bash /opt/iluma-city-private/update.sh '$tag'"

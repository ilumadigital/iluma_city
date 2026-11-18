#!/usr/bin/env bash
# ILUMA CITY / Phase 1 — initial encrypted Finance + Keycloak recovery snapshot.
# DOES NOT stop/restart/delete existing containers, services or Docker volumes.
set -Eeuo pipefail
umask 077

DEST="/root/iluma-finance-recovery"
SOURCE="/opt/iluma-finance"
STAGE=""
PARTIAL=""
EXIT_OK=0

cleanup() {
  local code=$?
  unset BACKUP_PASSPHRASE BACKUP_CONFIRM 2>/dev/null || true
  if [[ -n "$STAGE" && "$STAGE" == "$DEST"/.working.* && -d "$STAGE" ]]; then
    rm -rf -- "$STAGE"
  fi
  if [[ "$EXIT_OK" != "1" && -n "$PARTIAL" && -f "$PARTIAL" ]]; then
    rm -f -- "$PARTIAL"
  fi
  if [[ "$code" -ne 0 ]]; then echo "BACKUP FAILED — running services remain untouched." >&2; fi
}
trap cleanup EXIT

[[ "$(id -u)" == "0" ]] || { echo "Run as root" >&2; exit 1; }
[[ -t 0 ]] || { echo "Run in an interactive SSH terminal to enter the encryption passphrase." >&2; exit 1; }
for cmd in docker gpg tar gzip sha256sum mktemp df sort awk; do
  command -v "$cmd" >/dev/null 2>&1 || { echo "Missing required command: $cmd" >&2; exit 1; }
done
[[ -f "$SOURCE/docker-compose.yml" && -f "$SOURCE/.env" ]] || { echo "Finance compose/.env missing" >&2; exit 1; }
[[ -d "$SOURCE/keycloak/themes" ]] || { echo "Keycloak theme directory missing" >&2; exit 1; }
for name in finance-frontend finance-backend finance-postgres keycloak keycloak-postgres; do
  [[ "$(docker inspect -f '{{.State.Running}}' "$name" 2>/dev/null || true)" == "true" ]] || {
    echo "Required container $name is not running. Aborting." >&2; exit 1;
  }
done

# Read secret directly from the interactive terminal, NOT the GPG pinentry agent.
# The value is held only in this Bash process, never in argv, logs, or shell history.
printf '\nEncryption passphrase for the NEW archive (at least 20 characters).\n'
IFS= read -r -s -p 'Passphrase: ' BACKUP_PASSPHRASE
printf '\n'
IFS= read -r -s -p 'Repeat passphrase: ' BACKUP_CONFIRM
printf '\n'
if [[ "${#BACKUP_PASSPHRASE}" -lt 20 || "$BACKUP_PASSPHRASE" != "$BACKUP_CONFIRM" ]]; then
  echo "Passphrase missing, too short, or entries did not match. No backup started." >&2
  unset BACKUP_PASSPHRASE BACKUP_CONFIRM
  exit 1
fi
unset BACKUP_CONFIRM
echo "Passphrase accepted. Keep it in your off-server password manager."

mkdir -p "$DEST"
chmod 700 "$DEST"
STAGE="$(mktemp -d "$DEST/.working.XXXXXXXX")"
mkdir -p "$STAGE/sql" "$STAGE/images" "$STAGE/meta"
timestamp="$(date -u +%Y%m%dT%H%M%SZ)"
archive="$DEST/iluma-finance-recovery-$timestamp.tar.gz.gpg"
PARTIAL="$archive.partial"
[[ ! -e "$archive" && ! -e "$PARTIAL" ]] || { echo "Backup filename exists" >&2; exit 1; }

echo "[1/6] PostgreSQL 16 dumps and cluster-global roles..."
printf 'finance-postgres\tiluma_finance\nfinance-postgres\tpostgres\nkeycloak-postgres\tkeycloak_db\nkeycloak-postgres\tpostgres\n' > "$STAGE/meta/databases.tsv"
for container in finance-postgres keycloak-postgres; do
  docker exec "$container" sh -c 'exec pg_dumpall -U "$POSTGRES_USER" --globals-only' > "$STAGE/sql/$container-globals.sql"
  [[ -s "$STAGE/sql/$container-globals.sql" ]] || { echo "Empty globals dump for $container" >&2; exit 1; }
done
while IFS=$'\t' read -r container dbname; do
  output="$STAGE/sql/$container-$dbname.dump"
  docker exec "$container" sh -c 'exec pg_dump -U "$POSTGRES_USER" -d "$1" -Fc' sh "$dbname" > "$output"
  [[ -s "$output" ]] || { echo "Empty dump for $container / $dbname" >&2; exit 1; }
  docker exec -i "$container" pg_restore -l < "$output" >/dev/null
  echo "  checked: $container / $dbname"
done < "$STAGE/meta/databases.tsv"

echo "[2/6] Inspect actual running Docker images (not potentially changed tags)..."
: > "$STAGE/meta/running-images.tsv"
: > "$STAGE/meta/image-ids.txt"
for container in finance-frontend finance-backend finance-postgres keycloak keycloak-postgres; do
  image_id="$(docker inspect -f '{{.Image}}' "$container")"
  image_tag="$(docker inspect -f '{{.Config.Image}}' "$container")"
  printf '%s\t%s\t%s\n' "$container" "$image_tag" "$image_id" >> "$STAGE/meta/running-images.tsv"
  printf '%s\n' "$image_id" >> "$STAGE/meta/image-ids.txt"
done
sort -u "$STAGE/meta/image-ids.txt" -o "$STAGE/meta/image-ids.txt"

echo "[3/6] Conservative available-disk check..."
image_bytes=0
while IFS= read -r image_id; do
  bytes="$(docker image inspect -f '{{.Size}}' "$image_id")"
  image_bytes=$((image_bytes + bytes))
done < "$STAGE/meta/image-ids.txt"
free_bytes="$(df -B1 --output=avail "$DEST" | awk 'NR==2 {print $1}')"
required_bytes=$((image_bytes * 3 + 2147483648))
if (( free_bytes < required_bytes )); then
  echo "Not enough free disk space for image export + encrypted archive" >&2
  echo "Available bytes: $free_bytes, estimated required: $required_bytes" >&2
  exit 1
fi

echo "[4/6] Save exact running Docker images..."
# IDs below come from Docker inspect and are SHA-256 identifiers, never user input.
# shellcheck disable=SC2046
docker image save -o "$STAGE/images/finance-and-keycloak-images.tar" $(cat "$STAGE/meta/image-ids.txt")
[[ -s "$STAGE/images/finance-and-keycloak-images.tar" ]] || { echo "Empty image archive" >&2; exit 1; }

echo "[5/6] Package source, Compose, Keycloak theme and Nginx; encrypt as AES256..."
{
  printf 'Backup UTC: %s\n' "$timestamp"
  printf 'Host: %s\n' "$(hostname)"
  printf 'Finance Git revision: %s\n' "$(git -C "$SOURCE" rev-parse HEAD 2>/dev/null || echo unknown)"
  printf 'Contains /opt/iluma-finance INCLUDING .env; SQL dumps/roles; Docker images; /etc/nginx (when present).\n'
  printf 'ONLINE snapshot: each database consistent, but two PostgreSQL clusters not captured atomically.\n'
  printf 'For FINAL cutover: freeze Finance writes, back up again, reconcile all data.\n'
  printf 'Keep archive and GPG passphrase separately; never upload decrypted contents to GitHub.\n'
  printf 'Restore manually: decrypt and extract on isolated host, docker load images,\n'
  printf 'retag by meta/running-images.tsv, restore PostgreSQL 16 globals and databases,\n'
  printf 'supply .env securely, reconfigure domains/TLS, and test Keycloak + Finance.\n'
  printf 'Do not apply globals to an existing PostgreSQL server without reviewing role conflicts.\n'
} > "$STAGE/meta/RESTORE_START_HERE.txt"
docker ps --format '{{.Names}} | {{.Image}} | {{.Status}}' > "$STAGE/meta/container-snapshot.txt"
( cd "$STAGE" && sha256sum sql/*.dump sql/*.sql images/*.tar > meta/PAYLOAD_SHA256SUMS )
set -- opt/iluma-finance
if [[ -d /etc/nginx ]]; then set -- "$@" etc/nginx; fi
echo "  Using terminal-entered passphrase via a private file descriptor (no pinentry window)."
tar -C / \
  --exclude='opt/iluma-finance/node_modules' \
  --exclude='opt/iluma-finance/frontend/node_modules' \
  --exclude='opt/iluma-finance/frontend/dist' \
  --exclude='opt/iluma-finance/frontend/.next' \
  --exclude='opt/iluma-finance/logs.txt' \
  --exclude='opt/iluma-finance/logs2.txt' \
  --exclude='opt/iluma-finance/backups' \
  -cf - "$@" -C "$STAGE" . \
  | gzip -1 \
  | gpg --batch --yes --no-symkey-cache --pinentry-mode loopback \
      --passphrase-fd 3 --symmetric --cipher-algo AES256 \
      --output "$PARTIAL" 3<<<"$BACKUP_PASSPHRASE"
[[ -s "$PARTIAL" ]] || { echo "Encrypted archive missing" >&2; exit 1; }

echo "[6/6] Verify decryptability + compressed TAR integrity (not a restore test)..."
gpg --quiet --batch --yes --no-symkey-cache --pinentry-mode loopback \
  --passphrase-fd 3 --decrypt "$PARTIAL" 3<<<"$BACKUP_PASSPHRASE" | tar -tzf - >/dev/null
unset BACKUP_PASSPHRASE
mv -- "$PARTIAL" "$archive"
( cd "$DEST" && sha256sum "$(basename "$archive")" > "$(basename "$archive").sha256" )
EXIT_OK=1
echo "INITIAL BACKUP CREATED AND READ-VERIFIED:"
ls -lh "$archive" "$archive.sha256"
echo "NEXT: copy both files OFF the server. Then restore-test on an isolated host."
echo "No Finance, Keycloak, or other running service was stopped or changed."

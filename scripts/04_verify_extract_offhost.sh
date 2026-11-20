#!/usr/bin/env bash
# ILUMA CITY Phase 1: decrypt and verify previously created Finance recovery archive.
# Run on the user's restore workstation, NOT on production Hetzner.
# Writes plaintext SQL, .env and images in a private local directory.
set -Eeuo pipefail
umask 077

archive="${1:-$HOME/iluma-finance-recovery/iluma-finance-recovery-20261118T152835Z.tar.gz.gpg}"
base="$(dirname "$archive")"
checksum="$archive.sha256"
lab="$base/restore-lab"
made_lab=0
ok=0
restore_passphrase=""

cleanup() {
  local code=$?
  unset restore_passphrase 2>/dev/null || true
  if (( made_lab == 1 && ok != 1 )) && [[ -d "$lab" && "$lab" == "$base/restore-lab" ]]; then
    echo "Cleaning incomplete decrypted restore lab (encrypted backup is preserved)." >&2
    rm -rf -- "$lab"
  fi
  if (( code != 0 )); then echo "RESTORE-LAB EXTRACTION FAILED. No Docker services were changed." >&2; fi
}
trap cleanup EXIT

[[ -t 0 ]] || { echo "Please run in an interactive local terminal." >&2; exit 1; }
for command_name in gpg tar sha256sum df awk; do
  command -v "$command_name" >/dev/null || { echo "Missing: $command_name" >&2; exit 1; }
done
[[ -f "$archive" && -f "$checksum" ]] || { echo "Encrypted backup or checksum file missing." >&2; exit 1; }
[[ ! -e "$lab" ]] || { echo "Restore lab already exists: $lab; refusing to overwrite or delete it." >&2; exit 1; }

echo "[1/4] Check encrypted backup matches original SHA-256..."
( cd "$base" && sha256sum -c "$(basename "$checksum")" )

echo "[2/4] Check available disk and create private restore folder..."
available_kib="$(df -Pk "$base" | awk 'NR==2 {print $4}')"
if (( available_kib < 8 * 1024 * 1024 )); then
  echo "At least 8 GiB of available space required for safe extraction." >&2; exit 1
fi
mkdir -m 700 -- "$lab"
made_lab=1

echo "[3/4] Decrypt and unpack the archive into a LOCAL folder only..."
echo "Passphrase is read silently; it is not added to shell history or command arguments."
IFS= read -r -s -p 'GPG archive passphrase: ' restore_passphrase
printf '\n'
[[ -n "$restore_passphrase" ]] || { echo "Passphrase cannot be empty." >&2; exit 1; }
gpg --quiet --batch --yes --no-symkey-cache --pinentry-mode loopback \
    --passphrase-fd 3 --decrypt "$archive" 3<<<"$restore_passphrase" \
  | tar --extract --gzip --file - --directory "$lab" --no-same-owner --no-same-permissions
unset restore_passphrase

echo "[4/4] Verify extracted SQL archives and Docker image export against original hashes..."
for path in \
  "$lab/meta/PAYLOAD_SHA256SUMS" \
  "$lab/sql/finance-postgres-iluma_finance.dump" \
  "$lab/sql/keycloak-postgres-keycloak_db.dump" \
  "$lab/images/finance-and-keycloak-images.tar" \
  "$lab/opt/iluma-finance/docker-compose.yml"; do
  [[ -f "$path" ]] || { echo "Required archive item missing: $path" >&2; exit 1; }
done
( cd "$lab" && sha256sum -c meta/PAYLOAD_SHA256SUMS )
printf 'Created from checksum-verified encrypted ILUMA Finance backup.\n' > "$lab/.ILUMA_CITY_RESTORE_LAB"
chmod 600 "$lab/.ILUMA_CITY_RESTORE_LAB"
ok=1

echo
echo "ENCRYPTED ARCHIVE AND EXTRACTED CONTENT VERIFIED."
echo "LAB=$lab"
echo "CAUTION: LAB CONTAINS PLAINTEXT CUSTOMER DATA AND CREDENTIALS."
echo "Keep it local, private, and out of all Git repositories/cloud-synced folders."
echo "No Docker containers or production services were touched."

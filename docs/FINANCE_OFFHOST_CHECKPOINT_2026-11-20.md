# ILUMA Finance — off-host backup verification checkpoint

**Checkpoint:** 2026-11-20 (reported by user; encrypted backup originally created 2026-11-18).  
**Source:** terminal transcript provided by user. No direct server or local workstation access.

## Verified so far

- Existing Hetzner host successfully generated a 561 MB encrypted backup:
  `/root/iluma-finance-recovery/iluma-finance-recovery-20261118T152835Z.tar.gz.gpg`
- Includes initial PostgreSQL logical exports of Finance + Keycloak, source/configuration, actual-running Docker images, and Nginx configuration, as specified in `scripts/03_create_encrypted_finance_backup.sh`.
- Backup script verified GPG decryption and compressed TAR listing **on source host**.
- User copied archive and corresponding `.sha256` from Hetzner to **GIANNIS-WS** at `~/iluma-finance-recovery/` using SCP.
- User ran `sha256sum -c iluma-finance-recovery-20261118T152835Z.tar.gz.gpg.sha256` on GIANNIS-WS; output:
  ```
  iluma-finance-recovery-20261118T152835Z.tar.gz.gpg: OK
  ```

## Meaning

- **Backup created:** yes
- **Encrypted container decryptability / TAR list check on source:** yes
- **First off-host copy and end-to-end transfer integrity:** yes
- **Second independent storage copy:** not yet confirmed
- **Actual clean restore of PostgreSQL + Keycloak + Finance:** not yet completed
- **Final write-frozen cutover backup:** not yet completed

## Next instructions

1. Keep both current files unchanged; store GPG passphrase in password manager independently of the archive. Do not commit secrets, database contents, archive or key to GitHub.
2. Create a SECOND independent encrypted archive copy in a separate storage failure domain (e.g. encrypted external disk or appropriately protected private cloud object storage). Check its SHA256 against the original.
3. Assess isolated restore environment (prefer a separate host or workstation capable of Docker): `uname -m`, `free -h`, `df -h ~`, `docker --version`, `docker compose version`, `gpg --version`. Do not run production Compose directly on the workstation.
4. Restore in isolated Docker network using new database volumes, no production bindings or public DNS; test Keycloak login and Finance data integrity after secure decryption, image loading and DB restores.
5. Only then plan a controlled migration and final backup after freezes/acceptance tests.

**Do NOT** stop Finance/Keycloak; delete volumes; change existing server, firewall, Nginx or production DNS during this checkpoint.

Minor note: workstation SSH warning `~/.ssh/id_rsa: Is a directory` did not prevent password-based SCP transfer; should be addressed separately, without deleting SSH keys during recovery.

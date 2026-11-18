# ILUMA CITY — Initial encrypted ILUMA Finance recovery snapshot

**Project:** `ilumadigital/iluma_city`  
**Target server:** current Hetzner CPX22.  
**Applies to:** existing `/opt/iluma-finance` with `finance-postgres`, `keycloak-postgres`, `finance-backend`, `finance-frontend`, `keycloak`.

## Scope and limitations

The script `scripts/03_create_encrypted_finance_backup.sh` is **an initial online backup**. It should not stop, restart, prune or alter any existing Docker service. It writes a root-only working folder and an **AES256 symmetrically encrypted** final archive under `/root/iluma-finance-recovery/`.

The archive includes:
- `pg_dump -Fc` of both business databases (`iluma_finance`, `keycloak_db`) and the default `postgres` database of each of the two PostgreSQL 16 clusters.
- PostgreSQL `pg_dumpall --globals-only` from each cluster (roles, tablespaces and global privileges).
- Actual **running image IDs** of `finance-frontend`, `finance-backend`, `finance-postgres`, `keycloak`, `keycloak-postgres`, and offline `docker image save` archive.
- `/opt/iluma-finance`, including local Git history, Compose, Dockerfiles, Keycloak themes, and **.env credentials**; excludes only regenerable dependencies/build outputs, logs and the almost-empty backup folder.
- `/etc/nginx`, if present, for host routing context. It may also contain unrelated configuration; review before any restore.
- Recovery manifest and SHA256 checksums of the SQL and image payloads.

**Warning:** The archive contains credentials and database records. Treat it as a **HIGHLY CONFIDENTIAL** secret even though encrypted. Temporary SQL dump files exist briefly under a root-only folder on the server and are removed by the script after completion. Never commit or upload archive, decrypted files, or passphrase to GitHub, chat or public storage.

`/etc/letsencrypt` and other external services are **not included**. TLS and domain routing must be re-provisioned for a new server.

This does not capture a cross-cluster atomic point in time. At actual cutover, pause Finance writes and take a **new final backup** so Finance + Keycloak user state is consistent.

## Before running

1. Confirm `gpg --version`, `docker ps`, `df -h /`. Install or correct prerequisites manually only if needed; the script installs nothing.
2. Choose a period of low activity. Image archiving is **non-disruptive but can use disk I/O**; on a 4GB host monitor resource pressure.
3. Save a strong, unique GPG passphrase into a reputable password manager **outside the server**. Without it the archive is not recoverable.
4. Obtain the script from the trusted **private repository**. Do not use an unauthenticated random URL or `curl | bash`.

Example (from local computer after downloading the file):
```bash
scp scripts/03_create_encrypted_finance_backup.sh root@46.225.189.28:/tmp/
ssh root@46.225.189.28
bash -n /tmp/03_create_encrypted_finance_backup.sh
bash /tmp/03_create_encrypted_finance_backup.sh
```
Keep the SSH terminal interactive; **do not redirect standard input**. The script prompts twice in the terminal (passphrase + confirmation) **before any exports** and sends the passphrase to GPG over a private file descriptor using `--pinentry-mode loopback`. There is no graphical GPG passphrase window and the passphrase is not written to shell history or command-line arguments. It is discarded when the script exits. **Do not paste the passphrase into chat.**

The final log prints a complete encrypted filename, for example:
`/root/iluma-finance-recovery/iluma-finance-recovery-YYYYMMDDTHHMMSSZ.tar.gz.gpg`.
It writes a paired `.sha256` file.

## Transfer off-host (required)

On your own computer, copy the two files into a private directory that is also backed up by a separate storage provider, for example:

```bash
mkdir -p "$HOME/iluma-finance-recovery"
scp root@46.225.189.28:/root/iluma-finance-recovery/iluma-finance-recovery-YYYYMMDDTHHMMSSZ.tar.gz.gpg "$HOME/iluma-finance-recovery/"
scp root@46.225.189.28:/root/iluma-finance-recovery/iluma-finance-recovery-YYYYMMDDTHHMMSSZ.tar.gz.gpg.sha256 "$HOME/iluma-finance-recovery/"
cd "$HOME/iluma-finance-recovery"
sha256sum -c iluma-finance-recovery-YYYYMMDDTHHMMSSZ.tar.gz.gpg.sha256
```

Replace `YYYYMMDDTHHMMSSZ` with the exact filename printed by the script. Some systems (macOS) use `shasum -a 256 -c` rather than `sha256sum -c`.

Do not consider a same-host copy sufficient. Use a **second independent storage location** and test access to it.

## Initial local verification (NOT a restore test)

On a secure separate machine with GPG:
```bash
gpg --decrypt iluma-finance-recovery-YYYYMMDDTHHMMSSZ.tar.gz.gpg | tar -tzf - | head
```

If you need the contents, extract into a secure isolated destination (files will contain plaintext secrets; delete securely when no longer needed):
```bash
mkdir -m 700 ./isolated-restore-work
gpg --decrypt iluma-finance-recovery-YYYYMMDDTHHMMSSZ.tar.gz.gpg | tar -xzf - -C ./isolated-restore-work
```

Check `meta/PAYLOAD_SHA256SUMS` within the extracted archive. For example, if extracted `meta`, `sql`, `images` are in the same directory:
```bash
cd isolated-restore-work
sha256sum -c meta/PAYLOAD_SHA256SUMS
```

## Real restore validation (must be documented before Finance retirement)

On an **isolated new VM or a separate Docker Compose project** with unique private networks, volumes and NO conflicting published ports:

1. Install supported Docker/Compose; use compatible OS and architecture.
2. Restore the archived directory and inspect `docker-compose.yml` and `.env` **securely**. Do not overwrite a running `/opt/iluma-finance` directory in place.
3. `docker load -i images/finance-and-keycloak-images.tar`. See `meta/running-images.tsv` for original container, image tag and exact running image ID. Retag by ID manually where needed.
4. Create fresh **independent PostgreSQL 16 clusters**. Review `sql/finance-postgres-globals.sql` and `sql/keycloak-postgres-globals.sql` before import. Existing built-in roles can conflict; do not apply to shared or production PostgreSQL.
5. Restore each database with `pg_restore` into its matching cluster; `finance-postgres-iluma_finance.dump` and `keycloak-postgres-keycloak_db.dump` are the critical application databases. Also verify whether the default `postgres` DB contains anything beyond its ordinary catalog. Test row counts and schema.
6. Start Keycloak and Finance in a **restricted** private environment with appropriate URLs/auth issuer for that environment. Validate login, client records and reporting on test host. Do not expose real production credentials to the Internet.
7. Record test date, exact commands, schema checks, sample flows, problems and result in Issue #2. Until then, the backup is **archive-verified only, not restore-verified**.

**No** `docker compose down -v`, volume removal, `docker system prune --volumes`, Keycloak shutdown or Finance cutover until the restore gate is passed.

Official references:
- PostgreSQL 16: https://www.postgresql.org/docs/16/backup-dump.html
- Docker save: https://docs.docker.com/reference/cli/docker/image/save/
- GnuPG: https://www.gnupg.org/documentation/manuals/gnupg/

## Troubleshooting — GPG agent / pinentry timeout

If an older version of the backup script prints `gpg: problem with the agent: Timeout`, `error creating passphrase: Operation cancelled` and `BACKUP FAILED`, **no final backup was created**. Running services were not stopped. Download and copy the **updated** `03_create_encrypted_finance_backup.sh` again, replacing `/tmp/03_create_encrypted_finance_backup.sh` on the server, then run `bash -n` and execute it in a normal interactive SSH terminal.

The updated script accepts the passphrase directly in the terminal and uses GPG loopback mode; do **not** put a password into shell commands, environment variables, `gpg --passphrase '...'`, or GitHub. A second GPG failure is a stop condition — send only the sanitized error output for diagnosis.

The SSH warning `Load key .../.ssh/id_rsa: Is a directory` is a separate **local SSH key configuration** issue. It falls back to password authentication; do not delete or rename anything as part of the backup process.

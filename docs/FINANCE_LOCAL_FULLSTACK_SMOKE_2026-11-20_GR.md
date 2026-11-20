# ILUMA Finance — Local offline five-service recovery smoke test

**Stage:** 2026-11-20 — prepared but **NOT executed** on GIANNIS-WS yet.

## Status of previous gates

- Encrypted 2026-11-18 archive copied to GIANNIS-WS, external transfer SHA-256 passed.
- GPG extraction + SHA-256 verification of 7 archive payload files passed.
- PostgreSQL 16 `iluma_finance` imported successfully: 17 user tables.
- PostgreSQL 16 `keycloak_db` imported successfully: 90 user tables.
- Archived Compose and source readiness inspected read-only (scripts 06 and 07).
- **Second independent storage copy:** not yet confirmed.
- **Keycloak login / Finance frontend and backend functional restoration:** not yet tested.

## Why the original Compose cannot be run

Production Compose contains binding addresses under `10.8.0.1`, original container names, real domain names, credentials and SMTP settings. The frontend has Vite compile-time references to original endpoints. Starting it unmodified on the workstation risks an unintended external connection or misinterpreted test result.

## Script 08 — isolated 5-service smoke test

File: `scripts/08_local_fullstack_offline_smoke.py`.

This script is authored to **run ONLY on the local Linux GIANNIS-WS Docker Unix socket**, NOT over remote Docker/SSH. It does NOT run the production Compose, change production DNS, or modify the Hetzner host.

**What --preflight does:** parses the local restored Compose through a credential-suppressing process, validates image ID list, checks PostgreSQL database names/auth settings and Docker socket. It prints **no raw secrets** and does not create Docker objects.

**What --run does on GIANNIS-WS:**
1. Loads the **archived exact image IDs** into local Docker image cache. Note: Docker load can change local image tags; this does not stop containers but can affect future containers that refer to mutable tags. Check workstation Docker usage before executing.
2. Creates a brand-new Docker `--internal` bridge, two uniquely named database volumes, and five temporary containers, with no published ports. These can communicate with each other but should not reach the public Internet.
3. Restores `iluma_finance` and `keycloak_db` as PostgreSQL 16 schema/data (no owner/ACL changes), using passwords from the local encrypted archive.
4. Starts the archived Keycloak image using **local** Postgres connection, Keycloak hostname `http://keycloak:8080`, and original local Keycloak themes.
5. Starts archived Finance backend and frontend images in the same internal bridge. Backend is given **overridden local** database/OIDC/CORS settings; no real SMTP host/user/password.
6. Confirms public outbound TCP connectivity is BLOCKED from the backend, then probes Keycloak OIDC discovery, backend FastAPI OpenAPI and the frontend HTML **from inside the isolated bridge**.
7. On both success and failure, stops/removes ONLY its newly created test containers, temporary volumes and internal network. Leaves the decrypted restore lab and encrypted archive intact. Loaded Docker images remain cached locally.

The script **does not** print `.env`, passwords, SQL records, customer data, or container log bodies to stdout. Temporary environment files (containing real DB/OIDC credentials) are protected by user-only permissions and removed on exit. Existing Docker workloads on the workstation are not targeted; ensure sufficient available RAM before starting.

**No SMTP delivery is possible through an intentional external network path, because the test network is internal and no real SMTP host/credentials are used.** If the test reports unexpected Internet connectivity, it aborts.

### Commands on GIANNIS-WS

After a second encrypted backup copy is stored safely and verified:

```bash
cd ~/iluma-city-recovery-tools
git pull --ff-only
python3 -m py_compile scripts/08_local_fullstack_offline_smoke.py
python3 scripts/08_local_fullstack_offline_smoke.py --preflight
```

Proceed ONLY if `PREFLIGHT PASS`:

```bash
python3 scripts/08_local_fullstack_offline_smoke.py --run
```

Script 08 starts/stops **temporary local test services** as part of the recovery exercise. It will use Docker image cache, CPU, RAM, and local disk. Do not run on Hetzner, on a workstation Docker context that points to a remote host, or on a workstation with other critical local Docker workloads relying on mutable `postgres:16` tags without assessing their impact first.

**Ideal success footer:**

```text
Keycloak OIDC discovery: PASS
Finance backend FastAPI OpenAPI: PASS
Finance frontend static HTML: PASS
OFFLINE FIVE-SERVICE SMOKE TEST PASS.
Cleaning ONLY this test's temporary containers, volumes and network...
```

**If a probe fails:** the script still cleans up its own ephemeral resources; do not copy raw container logs or archived environment values into chat. Return only the sanitized lines from script 08. This is a diagnostic stage. A failed result does not imply the archive is corrupt (the two SQL restores have already passed independently).

## Scope: what a PASS would / would not prove

A PASS would confirm:
- Finance + Keycloak main DB exports restore into a fresh separate PostgreSQL 16 pair.
- Archived Keycloak image serves a local OIDC discovery document for the expected realm.
- Archived Finance backend responds to a local OpenAPI endpoint.
- Archived frontend serves HTML.
- The containers can run together without public port mappings and without outbound connections in this test.

A PASS would **not** prove:
- Interactive user login through a browser (public/localhost OIDC issuer, redirect URI, and Vite config must still be adapted).
- Accuracy/reconciliation of all financial reports and customer data.
- Original PostgreSQL role/ACL behavior (the import uses `--no-owner --no-acl`).
- Production Nginx/TLS, SMTP delivery or connectivity to other integrations.
- That Finance/Keycloak are safe to decommission. A full independent application restore with login and a second off-host copy remain mandatory.

## Essential rules

- NEVER execute original `/opt/iluma-finance/docker-compose.yml` with `docker compose up` on GIANNIS-WS.
- NEVER upload decrypted `~/iluma-finance-recovery/restore-lab`, SQL, `.env`, passwords, images with secrets, or archive to GitHub.
- NEVER stop/remove Finance or Keycloak on Hetzner yet.
- Keep the encrypted original archive `.gpg`, checksum, GPG passphrase and a second independent copy secure.


## Αποτυχία στο [1/6] — Docker image import (20/11/2026)

Στην πρώτη εκτέλεση `python3 scripts/08_local_fullstack_offline_smoke.py --run` στον GIANNIS-WS, το script σταμάτησε στο στάδιο `[1/6] Import archived running Docker images` με γενικό `Local command failed`. Το αρχικό script δεν διέκρινε αν απέτυχε το `docker image load` ή κάποιο `docker image inspect` μετά την εισαγωγή. **Δεν δημιουργήθηκαν καν Docker networks/volumes/containers σε αυτό το στάδιο.** Δεν έγινε καμία αλλαγή στον Hetzner.

Το `scripts/08_local_fullstack_offline_smoke.py` τροποποιήθηκε ώστε:
- Να **παραλείπει το docker image load** εφόσον όλα τα σωστά image IDs υπάρχουν ήδη τοπικά.
- Να ξεχωρίζει failure του import από failure ελέγχου IDs και να αναφέρει **μόνο ασφαλή κατηγορία** προβλήματος (π.χ. έλλειψη χώρου, Docker permission ή μορφή αρχείου), χωρίς raw logs/secrets.

**Πριν επιχειρήσεις ξανά οποιοδήποτε write operation**, κάνε read-only διάγνωση στο workstation:

```bash
cd ~/iluma-city-recovery-tools
git pull --ff-only
python3 -m py_compile scripts/09_diagnose_restore_image_import_readonly.py scripts/08_local_fullstack_offline_smoke.py
python3 scripts/09_diagnose_restore_image_import_readonly.py
```

Το `09` ελέγχει μόνο **τοπικό** Docker Unix socket, αντιστοίχιση original running image IDs με το local image store, Docker archive TAR headers και διαθέσιμο χώρο. **Δεν εισάγει images, δεν δημιουργεί containers, δεν εκθέτει ούτε αλλάζει μυστικά.**

Στείλε μόνο την sanitized έξοδο του `09`. Αναλόγως ευρημάτων θα αποφασιστεί αν πρέπει να ξαναδοκιμαστεί `08 --run`. Μη στείλεις το ακατέργαστο `docker image load` output ή το αποκρυπτογραφημένο archive.


## Read-only internal Docker archive inspection (after 09 result)

The user reported `09_diagnose_restore_image_import_readonly.py` PASS on GIANNIS-WS with:
- Five container entries, **four unique archived running image IDs**.
- **0/4** image IDs present in the local Docker image store following the failed first attempt.
- Image archive **1227.0 MiB**, valid TAR headers and a manifest/index present, 89 TAR members.
- **249.7 GiB free** on both Docker image store and recovery archive filesystem.

Disk capacity is therefore not an obvious explanation for failure. TAR headers alone do not prove that every image config/layer matches the archived image IDs.

Created `scripts/10_verify_docker_archive_manifest_readonly.py` for an offline, **read-only** check of the Docker `manifest.json`, expected SHA-256 image config digests, file/layer presence and platform metadata. It does **not** print raw image configuration (which could contain embedded secrets), load images, start containers or contact the Docker daemon.

On the GIANNIS-WS workstation:

```bash
cd ~/iluma-city-recovery-tools
git pull --ff-only
python3 -m py_compile scripts/10_verify_docker_archive_manifest_readonly.py
python3 scripts/10_verify_docker_archive_manifest_readonly.py
```

If it reports `RESULT: ARCHIVE MANIFEST, CONFIG DIGESTS AND LAYER PATHS CONSISTENT.`, a **new controlled retry of script 08** can narrow down why Docker refuses the import; 08 now reports a sanitized category for `docker image load` failures. Do not run the original Compose or reveal raw output from archived image configuration, SQL, passwords or `.env`.

If script 10 reports inconsistent/incomplete content, **stop** and review the original Docker backup from the Hetzner recovery copy; do not assume it is safe to recreate a different live snapshot by stopping services. Finance and Keycloak on Hetzner remain untouched.


## 20/11/2026 — Δεύτερη απόπειρα του 08 και διάγνωση Docker 29

Ο χρήστης εκτέλεσε επιτυχώς το `08 --preflight` και αμέσως μετά το `08 --run` στον GIANNIS-WS. Το **`docker image load` επέστρεψε exit code 0**, αλλά ο αμέσως επόμενος έλεγχος για τα **παλιά SHA-256 image IDs** απέτυχε: `4 of 4 original IDs unavailable after import`. Τα στάδια [2/6] έως [6/6] **δεν εκτελέστηκαν**, και δεν δημιουργήθηκαν προσωρινά Docker networks/volumes/containers.

Σημαντικό: αυτό το αποτέλεσμα **δεν αποδεικνύει** ότι δεν εισήχθησαν τα images. Ο Docker Engine **29** μπορεί να χρησιμοποιεί το **containerd image store** (ειδικά στις νέες εγκαταστάσεις), όπου η ταυτότητα image μπορεί να βασίζεται στο manifest/index digest και όχι στο SHA-256 του image config, όπως με legacy store. Επιπλέον, το αρχικό backup script εκτέλεσε `docker image save` **με image IDs**, πρακτική η οποία ενδέχεται να παραλείπει τα repository tag metadata. Επομένως, ο έλεγχος μόνο μέσω των παλιών image IDs είναι ανεπαρκής.

Πηγές:
- https://docs.docker.com/engine/storage/containerd/
- https://github.com/docker/cli/issues/6670
- https://github.com/docker/cli/issues/6383

### Επόμενος ασφαλής έλεγχος 11 — αντιπαραβολή image περιεχομένου

`scripts/11_compare_docker29_image_content_readonly.py`:
- Επιβεβαιώνει τον **τοπικό Docker Unix socket** και αναγνωρίζει την έκδοση Docker/αν υπάρχει ένδειξη containerd.
- Μετρά πόσα image records στο **encrypted-backup-derived Docker TAR manifest** έχουν `RepoTags`, **χωρίς να εμφανίζει ονόματα/tags**.
- Διαβάζει τα image configs **μόνο στη μνήμη** για την αρχιτεκτονική και την ταξινομημένη ακολουθία RootFS layer digests.
- Συγκρίνει αυτή την υπογραφή με τις υπογραφές των **τοπικά ορατών Docker images**, ακόμη και αν έχουν διαφορετικά IDs. Δεν εμφανίζει image IDs, rootfs hashes, configs, tags ή environment credentials.
- **Δεν κάνει Docker load, run, tag, rm, prune, αλλαγές δίσκου ή παραγωγικές εργασίες**.

Στον GIANNIS-WS:

```bash
cd ~/iluma-city-recovery-tools
git pull --ff-only
python3 -m py_compile scripts/11_compare_docker29_image_content_readonly.py
python3 scripts/11_compare_docker29_image_content_readonly.py
```

Το αποτέλεσμα θα καθορίσει αν χρειάζεται να ενημερώσουμε το script 08 ώστε να εντοπίζει image IDs μέσω περιεχομένου, ή να δημιουργήσουμε **νέο, τοπικό, εξ ορισμού tagged** recovery image TAR, χωρίς να αλλοιωθεί το πρωτότυπο backup. Μην τρέξεις ξανά `08 --run` πριν από αυτόν τον έλεγχο, μην κάνεις restart Docker/αλλαγή `daemon.json`, και μην διαγράψεις volumes/images/containers. Ο Hetzner παραμένει ανέπαφος.


## 20/11/2026 — Test 11 εντόπισε το πρόβλημα· το script 08 διορθώθηκε

Το read-only `11_compare_docker29_image_content_readonly.py` στον GIANNIS-WS επιβεβαίωσε:
- Docker Engine **29.9.3**, **containerd snapshotter ενεργός**.
- Original archive **4 images**, **0 repository-tag entries** και **4 manifest images χωρίς tags**.
- 19 images εμφανίζονται στον τοπικό Docker.
- **0/4** original image IDs ορατά, **1/4** με ίδιο rootfs παρά διαφορετικό ID, **3/4** χωρίς τοπική αντιστοίχιση βάσει RootFS.
- Καμία αλλαγή σε Docker images/volumes/containers από το 11.

Αυτό είναι συνεπές με το πρόβλημα `docker image save` χρησιμοποιώντας μόνο SHA-256 image IDs σε παλαιότερο Docker και μεταφορά σε νεότερο Docker 29 με containerd image store. Τα Docker configs/layer references του αρχικού TAR έχουν ήδη περάσει SHA-256/manifest validation. **Δεν υπάρχει λόγος να θεωρήσουμε ότι το αρχικό backup είναι κατεστραμμένο.** Δεν έχει ακόμη ολοκληρωθεί πλήρες application restore.

### Διόρθωση που καταχωρίστηκε στην branch

Το `scripts/08_local_fullstack_offline_smoke.py` πλέον χρησιμοποιεί `scripts/recovery_image_tags.py` για να:

1. Διαβάζει το αρχικό `finance-and-keycloak-images.tar` **χωρίς να το μεταβάλει**.
2. Φτιάχνει **νέο, προσωρινό και ιδιωτικό Docker TAR** με πέντε μοναδικά και μη συγκρουόμενα local tags, τα οποία αντιστοιχούν στις τέσσερις μοναδικές εικόνες (το postgres image είναι κοινό).
3. Εισάγει το **νέο tagged TAR** στο τοπικό Docker. Δεν αλλάζει daemon settings, δεν εκτελεί Docker prune, δεν πειράζει τον Hetzner.
4. Ελέγχει με `docker image inspect <temporary-local-tag>` το λειτουργικό, την αρχιτεκτονική Linux/AMD64 και τη σειρά των RootFS layer digests. Δεν βασίζεται πλέον στη διατήρηση των παλαιών SHA-256 image IDs.
5. Εκκινεί τις πέντε απομονωμένες δοκιμαστικές υπηρεσίες μόνο αφού οι πέντε τοπικές ετικέτες επιβεβαιωθούν.
6. Αφαιρεί στο τέλος **μόνο τα προσωρινά containers/volumes/network/tags** που δημιούργησε και σβήνει τον προσωρινό μη κρυπτογραφημένο tagged TAR. Κοινόχρηστο layer cache μπορεί να παραμείνει στον τοπικό Docker, χωρίς παραγωγικά workloads να διακόπτονται.

Έχει περάσει **GitHub Actions syntax/unit tests**, συμπεριλαμβανομένου unit test με συνθετικό `docker save` TAR χωρίς tags, διατήρηση του αρχικού TAR και σωστή χαρτογράφηση των πέντε υπηρεσιών. **Δεν έχει εκτελεστεί ακόμη πραγματικό end-to-end Docker 29 restore από τον χρήστη με αυτή τη νέα διόρθωση.**

### Νέα οδηγία για GIANNIS-WS

Εφόσον έχει επιβεβαιωθεί το δεύτερο ανεξάρτητο encrypted copy και δεν υπάρχουν συγκρούσεις με κρίσιμα τοπικά Docker workloads:

```bash
cd ~/iluma-city-recovery-tools
git pull --ff-only
python3 -m py_compile scripts/08_local_fullstack_offline_smoke.py scripts/recovery_image_tags.py
python3 scripts/08_local_fullstack_offline_smoke.py --preflight
```

Μόνο εφόσον το preflight είναι PASS:

```bash
python3 scripts/08_local_fullstack_offline_smoke.py --run
```

Αυτό είναι **πραγματική τοπική Docker λειτουργία**: φορτώνει images, φτιάχνει προσωρινές τοπικές εικόνες/tags, containers, volumes και internal-only δίκτυο. Τα πέντε services πρέπει να περάσουν smoke tests πριν επιχειρηθεί ξεχωριστό browser login. Αν εμφανιστεί αποτυχία, μοιράσου μόνο τα sanitized prints του script, **όχι raw container logs, περιεχόμενο archive ή .env**.

Πηγές για το φαινόμενο των image IDs/tags:
- https://docs.docker.com/engine/storage/containerd/
- https://github.com/docker/cli/issues/6670
- https://github.com/docker/cli/issues/6383


## 20/11/2026 — Δεύτερο import error: το προσωρινό tag δεν έγινε ορατό

Ο χρήστης εκτέλεσε `08 --run` με τον πρώτο μηχανισμό δημιουργίας προσωρινών tags. Το πρόγραμμα σταμάτησε στο **[1/6]** μετά το επιτυχές `docker image load`, με:

```text
RESTORE SMOKE TEST STOPPED: Imported Docker tag not visible in local image store: finance-frontend
```

Δεν ξεκίνησαν Finance ή Keycloak containers και δεν δημιουργήθηκαν προσωρινά δίκτυα/βάσεις. Η επιστροφή χωρίς σφάλμα του `docker load` **δεν** σημαίνει ότι το συγκεκριμένο tag καταχωρίστηκε στον Docker 29. Τα source backups και η παραγωγή δεν άλλαξαν.

### Περαιτέρω ανάλυση

Τα Docker-save TARs, ιδίως όταν παράγονται μέσω containerd, μπορεί να περιέχουν **και** `manifest.json` (συμβατό Docker-save) **και** `oci-layout` + `index.json` (OCI layout). Ο containerd importer **δίνει προτεραιότητα στο OCI layout αν υπάρχει ο δείκτης `oci-layout`** και επομένως δεν χρησιμοποιεί τα καινούργια tags που πρόσθεσε ο πρώτος μετατροπέας στο `manifest.json`. Βλ. [containerd importer source](https://cos.googlesource.com/third_party/docker/+/b0eed5ade62404ea70cad9fd86bc1a713e394acd/vendor/github.com/containerd/containerd/images/archive/importer.go), όπου ο κώδικας αναφέρει ότι εφόσον έχει δοθεί OCI layout το TAR εισάγεται ως OCI και αλλιώς ως Docker v1.1/1.2.

Διορθώθηκε το `scripts/recovery_image_tags.py` ώστε, **μόνο στο νέο προσωρινό TAR**, να παραλείπει τους OCI δείκτες `oci-layout` και `index.json`, να κρατά όλα τα config blobs και τα αναφερόμενα layer blobs αμετάβλητα και να τοποθετεί τα πέντε μοναδικά test tags στο `manifest.json` (ένα PostgreSQL image μοιράζονται δύο υπηρεσίες). Το original Docker TAR και το encrypted backup **δεν μεταβάλλονται**. Αν υπάρχει OCI layout, επίσης δεν δημιουργεί ανύπαρκτο/μη έγκυρο legacy `repositories` mapping.

Στο `08 --preflight` προστέθηκε ασφαλές μήνυμα για τη μορφή του archive, χωρίς secrets:

```text
Docker archive uses dual OCI/Docker format: YES
```

Μία συνθετική δοκιμή με **OCI και Docker dual-format TAR** ελέγχει ότι η προσωρινή εκδοχή δεν περιέχει πια `oci-layout`/`index.json`, αλλά διατηρεί ανέπαφα configs και layers και φέρει τα πέντε tags. Η δοκιμή είναι ενσωματωμένη στο GitHub CI. Η νέα διόρθωση **δεν έχει ακόμη επαληθευτεί σε πραγματικό Docker 29 με το archive του χρήστη**.

### Νέα τοπική δοκιμή μόνο στον GIANNIS-WS

Εκτέλεσε `git pull --ff-only`, και μετά `python3 scripts/08_local_fullstack_offline_smoke.py --preflight`. Αν το preflight δείξει `PREFLIGHT PASS` και το **`dual OCI/Docker format: YES`**, η διάγνωση εξηγεί το προηγούμενο import behavior. Εφόσον έχουν εκπληρωθεί οι προϋποθέσεις για ανεξάρτητο δεύτερο encrypted copy και ασφαλή τοπικά Docker workloads, μπορεί να γίνει νέα δοκιμή με `python3 scripts/08_local_fullstack_offline_smoke.py --run`.

Αν το preflight δείξει `dual OCI/Docker format: NO`, **μην ξανατρέξεις το `--run`**, επειδή η συγκεκριμένη αιτία δεν επιβεβαιώνεται· προτιμάται νέα read-only διερεύνηση.

Μη δείξεις raw Docker image output, configs, decrypted `.env` ή database rows σε chat/GitHub. Μην εκτελέσεις `docker image prune` ή αλλαγές Docker daemon. Ο Hetzner παραμένει ανέπαφος.


## ✅ 20/11/2026 — Ολοκληρώθηκε το πρώτο off-host full-stack smoke restore

**Τελικό αποτέλεσμα στο GIANNIS-WS: `OFFLINE FIVE-SERVICE SMOKE TEST PASS.`**

Μετά τη διόρθωση του `scripts/recovery_image_tags.py`, το πραγματικό αρχείο `finance-and-keycloak-images.tar` μετατράπηκε προσωρινά σε tagged Docker-save TAR, εισήχθη στον τοπικό Docker Engine 29.9.3 και **όλα τα προσωρινά images επαληθεύτηκαν ως Linux/AMD64 με τα αρχικά RootFS layers**. Το αρχικό backup δεν μεταβλήθηκε.

Η εκτέλεση του `scripts/08_local_fullstack_offline_smoke.py --run` είχε την εξής επιβεβαιωμένη πρόοδο:

| Βήμα | Αποτέλεσμα |
|---|---|
| 1. Load + verify πέντε προσωρινών Docker tags (4 μοναδικά images) | PASS |
| 2. Δημιουργία νέου internal-only Docker δικτύου και δοκιμαστικών volumes | PASS |
| 3. Επαναφορά δύο PostgreSQL 16 βάσεων | PASS, χωρίς SQL errors |
| 4. Εκκίνηση archived Keycloak με τοπικό DB/hostname | PASS στο επίπεδο εκκίνησης |
| 5. Εκκίνηση archived Finance backend και frontend | PASS στο επίπεδο εκκίνησης |
| 6. Keycloak OIDC discovery | PASS |
| 6. Finance backend FastAPI OpenAPI | PASS |
| 6. Finance frontend static HTML | PASS |
| Δημόσια εξερχόμενη σύνδεση IPv4 από το backend | BLOCKED, όπως απαιτείται |
| Cleanup προσωρινών containers, volumes, network, local image tags | Δηλώθηκε ως ολοκληρωμένο από το script· δεν έχει γίνει ανεξάρτητος έλεγχος υπολειμμάτων |

**Προσοχή:** Πρόκειται για **offline service-level smoke test**, **όχι** πλήρη πιστοποίηση αποκατάστασης Finance/Keycloak. Δεν έχει δοκιμαστεί πραγματικό browser login, authorization/roles, integrity των οικονομικών reports, exact PostgreSQL global roles/ACLs, production Nginx/TLS ή τυχόν εξαρτήσεις τρίτων υπηρεσιών. Το archived frontend μπορεί να περιέχει **build-time production Vite URLs**: **μην το εκθέσεις σε browser/Internet ως έχει**.

### Απαραίτητες πύλες πριν καταργηθεί οτιδήποτε στον Hetzner

1. **Επιβεβαίωση δεύτερου ανεξάρτητου off-host encrypted copy** του `.gpg` και του SHA-256 manifest, με διατήρηση GPG passphrase σε ξεχωριστό password manager. Η ύπαρξή του δεν έχει ακόμη επιβεβαιωθεί.
2. **Εντελώς ξεχωριστό, ασφαλές browser login lab**: τοπικά μόνο host bindings, πρόσβαση browser και auth issuer χωρίς production domains/redirects, frontend ξαναχτισμένο με test URLs, Keycloak clients/redirects ελεγμένα, και outbound Internet/email αποκλεισμένα. Να μη χρησιμοποιηθούν production credentials για login στο δοκιμαστικό περιβάλλον χωρίς απομόνωση.
3. **Acceptance tests δεδομένων και permissions**: έλεγχος login, key workflows Finance, αριθμών εγγραφών/αναφορών, role/ACL restore και ανάκαμψη σε δεύτερο host.
4. **Τελικό write-freeze και fresh backup στο cutover** με εκ νέου restore validation.

Ο **παραγωγικός Hetzner παραμένει ανέπαφος**. Δεν επιτρέπονται απενεργοποίηση Finance/Keycloak, αλλαγή DNS, διαγραφή Docker volumes ή migration cutover ακόμη.

### Προαιρετικός read-only έλεγχος υπολειμμάτων στο GIANNIS-WS

Οι εντολές διαβάζουν μόνο την κατάσταση του **τοπικού** Docker μετά τη δοκιμή και δεν διαγράφουν τίποτα:

```bash
docker ps -a --filter 'label=iluma.city.restore-test=true' --format '{{.Names}}'
docker volume ls --filter 'label=iluma.city.restore-test=true' --format '{{.Name}}'
docker network ls --filter 'label=iluma.city.restore-test=true' --format '{{.Name}}'
```

Εφόσον τα τρία αποτελέσματα είναι κενά, δεν έχουν παραμείνει τα χαρακτηρισμένα προσωρινά containers/volumes/networks που χρησιμοποιήθηκαν στα scripts 05/08. Αυτό **δεν** ελέγχει την τοπική cache image layers ή το αρχικό plaintext restore-lab· διατηρούνται ξεχωριστά.

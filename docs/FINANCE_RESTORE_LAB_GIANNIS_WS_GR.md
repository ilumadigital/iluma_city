# ILUMA CITY — Δοκιμή επαναφοράς Finance στον GIANNIS-WS

**Κατάσταση:** Το αρχικό κρυπτογραφημένο backup δημιουργήθηκε στον Hetzner και η αντιγραφή στον GIANNIS-WS πέρασε το `sha256sum -c` με `OK`. **Δεν έχει ακόμη δοκιμαστεί πραγματική επαναφορά.**

## Επιβεβαιωμένη δυνατότητα του GIANNIS-WS (20/11/2026)

- Linux x86_64, συμβατό με το x86_64 του Hetzner.
- RAM 14 GiB συνολικά / **5,6 GiB available** στο στιγμιότυπο.
- Τοπικός δίσκος **253 GB available**.
- Docker Engine 29.9.3 / Compose v5.7.0 / GnuPG 2.4.8.
- Συμπέρασμα: επαρκείς πόροι για **απομονωμένη δοκιμή των δύο PostgreSQL 16 βάσεων**. Οι αριθμοί δεν αποτελούν performance benchmark ή πιστοποίηση πλήρους application restore.

## Πρώτα: δεύτερο ανεξάρτητο backup

Κράτησε τα αρχικά αρχεία `iluma-finance-recovery-20261118T152835Z.tar.gz.gpg` και `.sha256` ανέπαφα. Πάρε **δεύτερο αντίγραφο σε ανεξάρτητη αποθήκευση**, π.χ. αποσυνδεόμενο εξωτερικό δίσκο που δεν μένει μονίμως προσαρτημένος, ή κρυπτογραφημένο private cloud storage. Μην ανεβάσεις τίποτα στο GitHub. Επαλήθευσε SHA-256 και στο δεύτερο αντίγραφο. Ο κωδικός GPG πρέπει να βρίσκεται **ξεχωριστά** στον password manager σου.

## 1. Κατέβασε τα scripts από το GitHub

Από το private repo `ilumadigital/iluma_city`, branch `feat/phase0-foundation`:

- `scripts/04_verify_extract_offhost.sh`
- `scripts/05_test_database_restore_isolated.sh`

Μπορείς να κάνεις clone το branch σε νέο φάκελο (εφόσον το GitHub authentication λειτουργεί στον υπολογιστή):

```bash
git clone --single-branch --branch feat/phase0-foundation \
  https://github.com/ilumadigital/iluma_city.git \
  "$HOME/iluma-city-recovery-tools"
```

Αν έχεις ήδη clone ή χρειάζονται GitHub credentials, χρησιμοποίησε το υπάρχον checkout / κατέβασε απευθείας τα scripts από το GitHub και τοποθέτησέ τα σε φάκελο εργαλείων. **Όχι `curl | bash`.**

## 2. Αποκρυπτογράφηση σε προσωπικό restore lab (τοπικά)

Έλεγξε τη σύνταξη και το περιεχόμενο των scripts πριν από εκτέλεση:

```bash
bash -n ~/iluma-city-recovery-tools/scripts/04_verify_extract_offhost.sh
bash -n ~/iluma-city-recovery-tools/scripts/05_test_database_restore_isolated.sh
```

Έπειτα:

```bash
bash ~/iluma-city-recovery-tools/scripts/04_verify_extract_offhost.sh
```

- Επαληθεύει ξανά το `.gpg` με το `.sha256`.
- Ζητά τον ήδη υπάρχοντα κωδικό GPG, **χωρίς εμφάνιση χαρακτήρων**.
- Αποκρυπτογραφεί στο τοπικό `~/iluma-finance-recovery/restore-lab` (`0700`).
- Επιβεβαιώνει SHA-256 για SQL dumps και Docker image export.
- **Δεν φορτώνει Docker images, δεν ξεκινά containers, δεν εφαρμόζει production Compose.**

**Προσοχή:** Μόλις αποσυμπιεστεί το archive, ο `restore-lab` περιλαμβάνει **plaintext `.env`, πραγματικά προσωπικά/οικονομικά δεδομένα και credentials**. Φύλαξέ τον σε τοπικό κρυπτογραφημένο δίσκο χωρίς cloud sync, χωρίς Git, με περιορισμένα δικαιώματα. Μην στείλεις τα αρχεία ή τις τιμές στην συνομιλία.

## 3. Δύο πραγματικές δοκιμαστικές βάσεις PostgreSQL

Μόνο αν το προηγούμενο στάδιο εμφανίσει `ENCRYPTED ARCHIVE AND EXTRACTED CONTENT VERIFIED`, εκτέλεσε στον **GIANNIS-WS**:

```bash
bash ~/iluma-city-recovery-tools/scripts/05_test_database_restore_isolated.sh
```

Το script:

- Επιβεβαιώνει ότι το Docker context δείχνει σε **τοπικό Unix socket** (όχι σε remote Docker daemon).
- Κατεβάζει `postgres:16` **εάν λείπει από τον τοπικό Docker host**.
- Δημιουργεί δύο **καινούργια, προσωρινά** volumes και containers με τυχαία μοναδικά ονόματα.
- Εκκινεί τα containers με **`--network none`, χωρίς καμία δημοσιευμένη πόρτα**.
- Για τη δοκιμή μόνο χρησιμοποιεί `POSTGRES_HOST_AUTH_METHOD=trust` σε πλήρως απομονωμένο δίκτυο. **Ποτέ σε production**.
- Εκτελεί `pg_restore --no-owner --no-acl --exit-on-error --single-transaction` από τα dumps `iluma_finance` και `keycloak_db`.
- Επαληθεύει ότι και οι δύο βάσεις έχουν κανονικούς application tables και **δεν εμφανίζει περιεχόμενο δεδομένων**.
- Αποσύρει μόνο τα δοκιμαστικά containers και volumes που δημιουργήθηκαν **από το ίδιο script**. Δεν αγγίζει άλλα Docker projects.

**Πεδίο του ελέγχου:** Οι δύο κύριες βάσεις ελέγχονται για **SQL schema + data restore**, με PostgreSQL 16. Ο έλεγχος χρησιμοποιεί `--no-owner --no-acl` και **δεν** αποδεικνύει ότι όλα τα original PostgreSQL roles/grants, το production Compose, το Keycloak ή η εφαρμογή Finance λειτουργούν σε ολοκληρωμένο restore.

Ο επιθυμητός τερματισμός:

```text
DB RESTORE TEST PASS — Finance + Keycloak PostgreSQL archives.
This proves ONLY the isolated SQL restore, not application login/operation.
```

## 4. Πώς συνεχίζουμε μετά το PASS

- Διαμόρφωση **ξεχωριστής κλειστής δοκιμαστικής στοίβας** για Finance+Keycloak, με νέο Compose project, δικά του volumes/ports/hosts και χωρίς production DNS ή εξωτερική επικοινωνία.
- Επαλήθευση αυθεντικοποίησης Keycloak, οικονομικών στοιχείων, ρυθμίσεων και κρίσιμων ροών Finance.
- Έλεγχος ότι τα archived Docker image IDs, theme, env και PostgreSQL roles ανασυντίθενται σωστά.
- Καταγραφή test results στο GitHub **χωρίς customer data ή secrets**.
- Τελικό backup **αφού παγώσουν οι εγγραφές στο παλιό Finance** κατά το cutover.

**Απαγορεύεται ακόμη** το stop/delete του Finance ή Keycloak, η διαγραφή volumes, αλλαγή DNS, ή η έκθεση του demo `city.iluma.gr` σε production. Η παραγωγή δεν αλλάζει σε αυτά τα βήματα.

Επίσημα references:
- PostgreSQL 16 pg_restore: https://www.postgresql.org/docs/16/app-pgrestore.html
- Docker isolation: https://docs.docker.com/engine/network/


## Αποτέλεσμα restore SQL — 20/11/2026 (επιβεβαιώθηκε από terminal GIANNIS-WS)

Το `scripts/05_test_database_restore_isolated.sh` ολοκληρώθηκε με `DB RESTORE TEST PASS`. Η δοκιμή έγινε στον **τοπικό Docker engine GIANNIS-WS**, με `--network none` και χωρίς δημοσιευμένες θύρες. Το archive επανέφερε επιτυχώς **17 application tables** στη `iluma_finance` και **90 application tables** στη `keycloak_db`, χωρίς σφάλματα SQL. Με το τέλος της δοκιμής καθαρίστηκαν τα **προσωρινά containers και volumes της δοκιμής**.

Το αποτέλεσμα **δεν** πιστοποιεί πλήρες login ή πλήρες Finance application restore, original DB roles/grants ή σύγκριση όλων των εγγραφών. Η δεύτερη ανεξάρτητη κρυπτογραφημένη αποθήκευση παραμένει προς επιβεβαίωση.

### Επόμενο στάδιο — εξέταση topology χωρίς secrets

Για το full-stack restore χρειάζεται να κατανοήσουμε τις εξαρτήσεις του παλιού Compose. Κατέβασε/ενημέρωσε το αρχείο `scripts/06_inspect_archived_compose_readonly.sh` και στον **GIANNIS-WS** εκτέλεσε:

```bash
cd ~/iluma-city-recovery-tools
git pull --ff-only
bash -n scripts/06_inspect_archived_compose_readonly.sh
bash scripts/06_inspect_archived_compose_readonly.sh
```

Το script διαβάζει **μόνο το αποκρυπτογραφημένο τοπικό archive**, εκτελεί `docker compose config --format json` χωρίς να ξεκινήσει services, και φιλτράρει άμεσα την έξοδο. Εμφανίζει μόνο service names, ονόματα environment keys (ΠΟΤΕ values), αναφορές dependencies, σχήματα port mappings, volume targets και ονόματα networks. **Μην εκτελέσεις/αντιγράψεις την πλήρη έξοδο `docker compose config`** καθώς μπορεί να περιέχει secrets. Μη στείλεις στην συνομιλία `.env`, SQL, tokens ή unredacted configuration.

Κατόπιν θα δημιουργηθεί ξεχωριστό restore Compose με καινούργια volumes και ασφαλή host bindings, χωρίς επανάχρηση της παραγωγικής ταυτότητας ή τρέχοντος live Keycloak.


## Επιβεβαιωμένο αποτέλεσμα 06 — Compose topology (20/11/2026)

Το script `scripts/06_inspect_archived_compose_readonly.sh` εκτελέστηκε επιτυχώς στον GIANNIS-WS. Τα αποτελέσματα δείχνουν πέντε υπηρεσίες, ένα δίκτυο `finance-network` και δύο named database volumes. Τα PostgreSQL και Keycloak image declarations είναι ανεξάρτητα από build, ενώ τα `finance-frontend` και `finance-backend` χρησιμοποιούν `build:` και **δεν έχουν image declaration** στο αρχικό Compose· τα πραγματικά running images περιλαμβάνονται παρ' όλα αυτά στο archive. Οι production port bindings `10.8.0.1:3005`, `10.8.0.1:8000`, `10.8.0.1:8081` **δεν πρέπει να αναπαραχθούν** στον υπολογιστή.

Οι ενεργές μεταβλητές περιλαμβάνουν `KC_HOSTNAME`, `KEYCLOAK_ISSUER`, `KEYCLOAK_SERVER_URL`, `BACKEND_CORS_ORIGINS`, `VITE_API_BASE_URL`, `VITE_KEYCLOAK_URL` και SMTP/Keycloak admin credentials. Το αρχικό production Compose και το `.env` απαγορεύεται να χρησιμοποιηθούν αυτούσια για το full-stack restore: τα παραγόμενα containers θα μπορούσαν να χρησιμοποιήσουν live URLs, e-mail ή άλλα εξωτερικά services.

### Επόμενος έλεγχος 07 — μόνο ανάγνωση, χωρίς values

```bash
cd ~/iluma-city-recovery-tools
git pull --ff-only
bash -n scripts/07_full_stack_restore_safety_profile_readonly.sh
bash scripts/07_full_stack_restore_safety_profile_readonly.sh
```

Το 07 εξετάζει **μόνο** το τοπικό `restore-lab`. Ελέγχει αν υπάρχουν οι Dockerfiles, αν frontend config φορτώνεται σε runtime ή κατά το build και κατατάσσει τις URL/domain μεταβλητές ως loopback, Docker-service ή nonlocal **χωρίς να εκτυπώνει τιμές, passwords, domains ή ιδιωτικά στοιχεία**. Δεν ξεκινά Docker containers ούτε τροποποιεί τη βάση, το lab ή τον Hetzner.

Έπειτα θα σχεδιαστεί νέο απομονωμένο Compose με καινούργια volumes, κλειστό egress, απενεργοποιημένο SMTP, ανεξάρτητο hostname για Keycloak, αποκλειστικά τοπική πρόσβαση και πραγματικά επιβεβαιωμένες ροές login. Παραμένει υποχρεωτική η δεύτερη ανεξάρτητη κρυπτογραφημένη αποθήκευση, καθώς δεν έχει επιβεβαιωθεί ακόμη.

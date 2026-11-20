# ILUMA CITY CRM — Χρήση πόρων Hetzner μετά την ασφαλή απομάκρυνση ILUMA Finance

**Απόφαση χρήστη — 20/11/2026.**

## Δύο διαφορετικά projects

- **ILUMA Finance:** ανεξάρτητη υφιστάμενη εφαρμογή οικονομικής διαχείρισης με PostgreSQL και Keycloak. **Δεν είναι CRM.**
- **ILUMA CITY:** ξεχωριστή, νέα εφαρμογή **CRM** που προορίζεται να λειτουργήσει στο **`city.iluma.gr`**. Το CITY **δεν αντικαθιστά λειτουργικά** το Finance, δεν χρειάζεται να αντιγράψει τις οικονομικές λειτουργίες του και δεν προβλέπεται μεταφορά των Finance δεδομένων στο CRM.

## Γιατί υλοποιούνται τα backups και restore tests

Ο τελικός σκοπός είναι η **ασφαλής έξοδος του ILUMA Finance από τον υπάρχοντα Hetzner server**, διατηρώντας δυνατότητα **ανεξάρτητης, πλήρους ανάκτησης** εκτός αυτού. Έτσι αποδεσμεύεται ο χώρος, η RAM και το λειτουργικό περιθώριο που καταλαμβάνουν οι Finance υπηρεσίες, ώστε να αξιοποιηθούν για το νέο ILUMA CITY CRM.

Οι δοκιμές αποκατάστασης **δεν είναι migration δεδομένων από Finance σε CITY**. Είναι απαίτηση ασφαλούς αρχειοθέτησης/ανάκτησης του Finance πριν από την απομάκρυνσή του.

## Επιβεβαιωμένη κατάσταση

- Εξωτερικό κρυπτογραφημένο Finance recovery archive και SHA-256 verification σε GIANNIS-WS: **PASS**.
- Απομονωμένες PostgreSQL16 βάσεις Finance/Keycloak: restored, συνολικά 17 + 90 application tables και επιπλέον πενταυπηρεσιακό restore smoke test: **PASS**.
- Keycloak OIDC discovery, Finance backend OpenAPI, Finance frontend static HTML και Docker internal-only outbound check: **PASS**.
- Αυθεντικοποίηση μέσω πραγματικού browser/PKCE, Finance δικαιώματα και κρίσιμες οικονομικές αναφορές: **ΕΚΚΡΕΜΟΥΝ**.
- PostgreSQL globals/original roles+ACLs: **ΕΚΚΡΕΜΟΥΝ**.
- **Δεύτερο ανεξάρτητο off-host encrypted backup** και ξεχωριστή ασφαλής διατήρηση passphrase: **ΔΕΝ ΕΧΟΥΝ ΑΚΟΜΗ ΕΠΙΒΕΒΑΙΩΘΕΙ**.
- ILUMA CITY CRM: **Phase 0 prototype στο GitHub**, όχι ολοκληρωμένη ή ενεργή παραγωγική εγκατάσταση στο `city.iluma.gr`.

## Ακολουθία λειτουργιών — χωρίς σύγχυση των projects

1. Ολοκλήρωση των υπολειπόμενων **Finance recovery acceptance tests** σε ανεξάρτητο περιβάλλον, περιλαμβανομένων browser login, πραγματικής ανάγνωσης βασικών workflows και ελέγχων consistency, χωρίς παραγωγικά endpoints.
2. Επιβεβαίωση **δύο ανεξάρτητων κρυπτογραφημένων backup αντιγράφων** εκτός του Hetzner, ελεγμένων checksums και ασφαλούς πρόσβασης στην passphrase.
3. Πριν αφαιρεθεί το Finance: τελικό backup, έλεγχος εξαρτήσεων/προσβάσεων και επιβεβαίωση ότι το Finance δεν πρέπει να παραμείνει online. **Απομάκρυνση από Hetzner μόνο με ρητή έγκριση χρήστη και επαληθευμένο recovery plan**, χωρίς ακούσιο stop της Keycloak υπηρεσίας που μπορεί να επηρεάζει άλλες εφαρμογές.
4. Προετοιμασία πραγματικής παραγωγικής εγκατάστασης του **CITY CRM** (ανεξάρτητο deployment, βάση, auth, backups, runtime security, HTTPS) στο `city.iluma.gr`.
5. Αξιοποίηση των ελευθερωμένων πόρων από το Finance για CITY, με έλεγχο της διαθέσιμης χωρητικότητας και διατήρηση όλων των άλλων εφαρμογών του server (iradios, helpdesk, wg-easy κ.λπ.). Καμία αυθαίρετη δέσμευση πόρων ούτε διαγραφή άλλων volumes.

**Δεν έχει γίνει ακόμη απομάκρυνση του Finance από τον Hetzner ή deployment του CITY.** Το παρόν αρχείο είναι η αποτύπωση της απόφασης, όχι εντολή εκτέλεσης της μετάβασης.


## 20/11/2026 — Script 15 preflight PASS, επόμενο βήμα δεύτερο ανεξάρτητο encrypted backup

Ο χρήστης επιβεβαίωσε ότι το `python3 scripts/15_local_keycloak_browser_pkce_lab.py --preflight` στον GIANNIS-WS πέρασε όλους τους ελέγχους για το τοπικό browser PKCE lab (Docker Unix socket, archive, θύρες localhost `18780` και `18781`). Αποτέλεσμα: `PREFLIGHT 15 PASS — no Docker resources changed.` Ωστόσο **`Second independent encrypted backup: NOT VERIFIED`**.

Για αυτό δημιουργήθηκε το `scripts/16_create_verify_independent_encrypted_copy.py`, το οποίο αποσκοπεί στη δημιουργία δεύτερου κρυπτογραφημένου backup αντιγράφου χωρίς πρόσβαση στον Hetzner. Η πρώτη και δεύτερη εγκατάσταση Finance/Keycloak **δεν πρέπει να σταματήσουν ή να αφαιρεθούν ακόμη**.

### Διαδικασία στον GIANNIS-WS

1. Σύνδεσε **εξωτερικό USB/SSD** ή άλλο πραγματικά ανεξάρτητο μέσο στον GIANNIS-WS. Ιδανικά ολόκληρος ο δίσκος να είναι κρυπτογραφημένος. Στον File Manager κάνε mount και βρες **την πραγματική διαδρομή** (συνήθως `/media/giannis/<MOUNTNAME>`). Αν χρειάζεται, εντολή **μόνο ανάγνωσης**: `lsblk -o NAME,SIZE,FSTYPE,MOUNTPOINTS,TRAN`.
2. Εκτέλεσε `cd ~/iluma-city-recovery-tools && git pull --ff-only`.
3. Προέλεγχος **μόνο ανάγνωσης** (`/media/giannis/TO-USB-SOU` είναι παράδειγμα, βάλε την αληθινή διαδρομή):

   ```bash
   python3 scripts/16_create_verify_independent_encrypted_copy.py --check --destination "/media/giannis/TO-USB-SOU"
   ```

4. Εφόσον ο προέλεγχος περάσει, αντιγραφή **μόνο** του `.tar.gz.gpg` και `.sha256`, χωρίς αντικατάσταση υπαρχόντων αρχείων:

   ```bash
   python3 scripts/16_create_verify_independent_encrypted_copy.py --copy --destination "/media/giannis/TO-USB-SOU"
   ```

   Το script συγκρίνει SHA-256 πριν/μετά την αντιγραφή και αρνείται να χρησιμοποιήσει τον ίδιο filesystem device ID ή να αντικαταστήσει υπάρχοντα backup. Στην επιτυχία θα αναφέρει `SECOND ENCRYPTED BACKUP COPY PASS` και θα εμφανίσει την ακριβή τοπική διαδρομή του δεύτερου `.gpg`. **Το διαφορετικό filesystem δεν αποδεικνύει από μόνο του διαφορετικό φυσικό hardware**: ο χειριστής πρέπει να βεβαιωθεί ότι είναι άλλο φυσικό αποθηκευτικό μέσο/ασφαλές offsite.

5. Επαλήθευση των απαιτήσεων του browser lab (χωρίς Docker write operations) με την πραγματική διαδρομή που εμφανίστηκε:

   ```bash
   python3 scripts/15_local_keycloak_browser_pkce_lab.py --preflight --second-backup "/media/giannis/TO-USB-SOU/iluma-finance-encrypted-recovery/iluma-finance-recovery-20261118T152835Z.tar.gz.gpg"
   ```

   Το τελευταίο filename είναι το αρχικό backup που επιβεβαιώθηκε μέσω output της προηγούμενης διαδικασίας· αν η πραγματική τοπική διαδρομή είναι διαφορετική, χρησιμοποίησε την **έξοδο του script 16**.

**Ασφάλεια:** το `16 --copy` κάνει τοπικές εγγραφές **μόνο στον εξωτερικό προορισμό**, όχι στον Hetzner, και δεν αγγίζει decrypted `restore-lab`, database/Keycloak secrets ή Docker containers. Δεν πρέπει να αντιγραφεί σε GitHub/cloud ο αποκρυπτογραφημένος φάκελος `restore-lab`. Η GPG passphrase διατηρείται ξεχωριστά. Το δεύτερο μέσο πρέπει να φυλάσσεται ανεξάρτητα από τον GIANNIS-WS.

**ΜΗΝ τρέξεις ακόμη `15 --run` και μη διαγράψεις το Finance.** Ακολουθεί browser test με προσωρινά containers και συγκεκριμένες συνθήκες λογαριασμού test, μετά την επιβεβαίωση του δεύτερου encrypted backup.


## 20/11/2026 — Google Drive encrypted δεύτερο backup: USER-VERIFIED SHA-256 PASS

Ο χρήστης επέλεξε **χειροκίνητη μεταφόρτωση σε ιδιωτικό Google Drive**, χωρίς να παραχωρήσει πρόσβαση σε ChatGPT/plugin. Σύμφωνα με τη διαδικασία που ακολούθησε:

1. Διατήρησε το αρχικό κρυπτογραφημένο `*.tar.gz.gpg` και το αντίστοιχο `*.sha256` στον `~/iluma-finance-recovery`.
2. Ανέβασε χειροκίνητα τα **δύο κρυπτογραφημένα/ελεγκτικά αρχεία** στο Google Drive, όχι τα decrypted Finance δεδομένα.
3. Κατέβασε ξανά τα ίδια αρχεία στο `~/iluma-drive-check` και εκτέλεσε `sha256sum -c` στο downloaded `.sha256`. **Ο ίδιος ανέφερε αποτέλεσμα `OK`**.

Αυτό παρέχει **user-attested cloud redundancy** και επιτυχημένο cryptographic round-trip integrity check. Η ύπαρξη/ιδιωτικότητα της remote Google Drive κόπιας **δεν επαληθεύτηκε με API** από το ChatGPT (κατόπιν επιθυμίας του χρήστη), ούτε το Google Drive λειτουργεί ως εγγύηση point-in-time snapshot. Κράτα το Drive folder private/restricted με 2FA και τη GPG passphrase χωριστά, εκτός Drive.

Το **Script 15** ανανεώθηκε ώστε να δέχεται και αυτή την εναλλακτική στο επόμενο μη τροποποιητικό preflight, χωρίς να απαιτεί δεύτερο τοπικό φυσικό drive:

```bash
cd ~/iluma-city-recovery-tools
git pull --ff-only
python3 scripts/15_local_keycloak_browser_pkce_lab.py --preflight \
  --drive-download-directory "$HOME/iluma-drive-check" \
  --confirm-drive-stored
```

Ο έλεγχος συγκρίνει εκ νέου το original encrypted `.gpg`, το downloaded από το Drive `.gpg` και τα δύο `.sha256` manifests με SHA-256 και απορρίπτει symlinks/διαφορετικό περιεχόμενο. `--confirm-drive-stored` σημαίνει ότι **ο χρήστης** επιβεβαιώνει πως το ιδιωτικό cloud αντίγραφο παραμένει διαθέσιμο (δεν γίνεται login στο Google Drive). Και τα δύο τοπικά αρχεία **επιτρέπεται να βρίσκονται στον ίδιο filesystem**, επειδή η ανεξάρτητη αντιγραφή που δηλώνεται είναι **στο Google Drive**, όχι στον δεύτερο τοπικό φάκελο.

**Μη δοθεί ακόμη `--run` εντολή**: πρώτα να ληφθεί και να επιθεωρηθεί η sanitized έξοδος αυτού του preflight. Αν αυτό επιβεβαιωθεί, το επόμενο test είναι μόνο Keycloak PKCE login στο GIANNIS-WS (δεν αποτελεί πλήρη Finance recovery acceptance). Δεν διαγράφουμε Finance/Keycloak ούτε αλλάζουμε παραγωγικό host/DNS. Η επιβεβαίωση της passphrase σε χωριστό ασφαλές storage και τα τελικά restore/data/workflow tests παραμένουν απαραίτητα πριν από retirement.

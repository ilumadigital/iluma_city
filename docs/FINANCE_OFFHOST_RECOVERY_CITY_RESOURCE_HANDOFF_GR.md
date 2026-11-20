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

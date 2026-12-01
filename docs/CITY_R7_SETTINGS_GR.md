# ILUMA CITY — R7 Κεντρικές Ρυθμίσεις και myDATA credentials

## Παραδοτέο

Μόνιμη διαδρομή `/settings` στο sidebar, κάτω από **System → Ρυθμίσεις**.

Το UI έχει δομημένα sections:

- ΑΑΔΕ myDATA (**λειτουργικό**)
- Εταιρεία (μελλοντικό)
- Χρήστες και ρόλοι (μελλοντικό)
- Ασφάλεια (λειτουργικός σύνδεσμος στη διαχείριση 2FA)
- Διασυνδέσεις (μελλοντικό)
- Ειδοποιήσεις (μελλοντικό)
- Αυτοματισμοί (μελλοντικό)
- Δεδομένα και αντίγραφα (μελλοντικό)

Δεν υπάρχουν ψεύτικα κουμπιά αποθήκευσης για τα μελλοντικά sections.

## myDATA: επιθυμητή εμπειρία

1. Login + 2FA ως **owner/admin**.
2. `/settings` → ΑΑΔΕ myDATA.
3. Συμπλήρωση **API Username** και **Subscription Key** (όχι
   TAXISnet, ΓΕΜΗ ή φιλικούς κωδικούς).
4. Αποθήκευση από το UI. Τα πεδία καθαρίζουν μετά το success.
5. Το GET εμφανίζει μόνο κατάσταση «Αποθηκευμένα» και ημερομηνία
   ενημέρωσης, **ποτέ username/key ή ciphertext**.
6. Ακολούθως `/invoices` → ανάγνωση τιμολογίων από ΑΑΔΕ.

Το UI υποστηρίζει αντικατάσταση/rotation credentials, χωρίς
εμφάνιση του προηγούμενου key.

## Μοντέλο ασφάλειας

- Better Auth session, TOTP/2FA, CRM owner/admin role και Origin
  για κάθε write, με no-store HTTP responses.
- Τα credentials κρυπτογραφούνται **πριν** μπουν στην PostgreSQL,
  με AES-256-GCM και τυχαίο IV 96-bit ανά save.
- Το authentication tag και το organization ID ως AAD εμποδίζουν
  την αντιγραφή encrypted records ανά tenant ή την αλλοίωση.
- `city_crm.integration_credentials` χρησιμοποιεί FORCE RLS.
  Μόνο owner/admin του συγκεκριμένου οργανισμού έχει SELECT,
  INSERT ή UPDATE. Ο app role δεν έχει DELETE.
- Το append-only `city_crm.integration_credential_events` κρατά
  μόνο actor, provider, event type και χρόνο, **χωρίς secrets**.
- Κεντρικό μυστικό αποκρυπτογράφησης
  `CITY_SETTINGS_ENCRYPTION_KEY` παράγεται **αυτόματα ΜΙΑ ΦΟΡΑ**
  από το προστατευμένο GitHub release workflow και φυλάσσεται
  root/0600 στο
  `/opt/iluma-city-private/.env.city-settings` στον Hetzner.
- Το αρχείο αυτό **δεν** περιέχει username ή Subscription Key
  και δεν ανεβαίνει στο GitHub.
- **Σημαντικό:** το κλειδί κρυπτογράφησης πρέπει να υπάρχει και στα
  disaster-recovery backup secrets. Αν χαθεί, τα encrypted keys
  δεν αποκρυπτογραφούνται· απαιτείται νέα καταχώριση από το UI.
- Το παλαιότερο `.env.city-mydata` δεν απαιτείται πλέον. Δεν
  ανακυκλώνουμε παλαιότερες plaintext μεταβλητές από αυτό.

## Απόλυτος περιορισμός ΑΑΔΕ

- `CITY_MYDATA_READ_ENABLED=true`
- `CITY_MYDATA_SYNC_ENABLED=false`
- Το CITY εκτελεί μόνο HTTP **GET** στην σταθερή επίσημη μέθοδο
  `RequestTransmittedDocs`.
- Δεν υπάρχει `SendInvoices`, `CancelInvoice`, ή άλλο write.
  Τα ίδια τα API credentials ενδέχεται να επιτρέπουν writes·
  είναι ο **κώδικας** που επιβάλλει την read-only λειτουργία.
- Η δημιουργία Clients από τιμολόγια **δεν έχει ενεργοποιηθεί**.
  Πρώτα επιβεβαιώνουμε με πραγματικό read ότι τα παραστατικά
  του timologio είναι διαθέσιμα.

## Έκδοση μέσω CI/CD

- PR: TypeScript + Next production build, synthetic myDATA XML tests,
  AES-GCM tests και PostgreSQL RLS owner/sales/cross-tenant tests.
- `db/migrations/0007_city_integration_settings.sql`: additive,
  χωρίς auth changes, εφαρμόζεται μία φορά και πριν από το app image
  λαμβάνεται archive-validated PostgreSQL backup.
- Το protected workflow εγκαθιστά το versioned myDATA override,
  ελέγχει το root key file και το schema/permissions.
  Προηγούμενα auth/CRM Compose settings παραμένουν ανέπαφα.
- **Δεν γίνεται deployment με merge**. Απαιτείται manual
  `CITY production release` από `main`.

## Αποδοχή παραγωγής

1. GitHub CI πράσινα και release workflow Success.
2. `https://city.iluma.gr/settings` → myDATA.
3. Αποθήκευση API Username + Subscription Key από το UI.
4. Refresh: κατάσταση «Αποθηκευμένα», χωρίς εμφάνιση key.
5. `/invoices` → ανάκτηση για γνωστό διάστημα.
6. Δοκιμή διαφορετικού viewer/sales user: 403 στα settings API.

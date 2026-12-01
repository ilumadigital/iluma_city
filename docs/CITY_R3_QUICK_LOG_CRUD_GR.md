# ILUMA CITY — Release 3: πλήρες CRUD ενεργειών Quick Log

## Παραδοτέο
- **Write:** δημιουργία της ενέργειας από τα υπάρχοντα κουμπιά
  Booked / SMS / Email / No, με Lead και σημείωση.
- **Edit:** δίπλα σε κάθε χειροκίνητη εγγραφή εμφανίζεται
  «Επεξεργασία», με αλλαγή Lead, αποτελέσματος και σημείωσης.
- **Delete:** «Διαγραφή» με επιβεβαίωση. Η εγγραφή παύει να
  εμφανίζεται στο Quick Log αλλά διατηρείται ως *soft delete* στη
  βάση, με χρήστη/ώρα διαγραφής και audit record.
- **Version check:** το API απορρίπτει αλλαγές που γίνονται πάνω
  σε παλιότερη έκδοση της εγγραφής (HTTP 409) αντί να
  αντικαθιστά σιωπηρά νεότερα δεδομένα.
- **Audit:** ο πίνακας `city_crm.activity_changes` καταγράφει
  κάθε αλλαγή/διαγραφή, παλιά και νέα κατάσταση, δράστη και
  idempotency key. Ο web app ρόλος δεν έχει UPDATE/DELETE στα
  audit entries.
- **Σημαντικό:** οι αυτόματες εγγραφές `status_change` είναι
  *audit events* αλλαγής κατάστασης Lead, γι' αυτό **δεν**
  επιτρέπεται η τροποποίηση ή διαγραφή τους.

## Ασφάλεια και DB
- Better Auth + 2FA + tenant membership + RBAC (owner/admin/sales),
  CSRF Origin, SQL parameters και ατομικές συναλλαγές PostgreSQL.
- RLS `FORCE` και περιορισμένος `city_crm_app` — ποτέ root DB
  access από τον web app κώδικα.
- `0004_city_activity_crud_audit.sql` είναι additive. Δεν πειράζει
  υπάρχοντα Leads, sessions και Quick Log entries. Ήδη applied
  `0002` και `0003` δεν επανεκτελούνται.
- Τα SQL acceptance tests κάνουν πραγματικά UPDATE, soft-delete,
  audit insert και αρνήσεις για viewer/cross-org/auth roles.

## Deployment
- Ένα GitHub PR προς `main`, CI typecheck/build + PostgreSQL RLS.
- Έπειτα **χειροκίνητο** `CITY production release` μέσω GitHub.
- Το versioned CD μεταφέρει το 0004, παίρνει backup + επικυρώνει
  `pg_restore -l`, εφαρμόζει migration εφάπαξ και εκτελεί health
  checks με δυνατότητα image rollback.
- Image rollback αφήνει το additive schema στη βάση. Αν γυρίσουμε
  σε R2 image μετά από soft-delete, το παλιό UI ενδέχεται να
  εμφανίσει και tombstoned entries, επειδή δεν φιλτράρει
  `deleted_at`. **Δεν** κάνουμε αυτόματο destructive DB rollback.

## Acceptance στο city.iluma.gr/quick-log
1. Πρόσθεσε ενέργεια με σημείωση → εμφανίζεται στο ιστορικό.
2. «Επεξεργασία» → άλλαξε αποτέλεσμα/σημείωση → αποθήκευση → F5.
3. «Διαγραφή» → επιβεβαίωση → F5, η εγγραφή δεν εμφανίζεται.
4. Έλεγξε ότι μια αλλαγή κατάστασης Lead παραμένει ως μη
   επεξεργάσιμο audit entry.

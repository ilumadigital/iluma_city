# ILUMA CITY — Release 5: πραγματικό πελατολόγιο Clients

## Ορατό παραδοτέο
- Νέα ενότητα **Clients** στο Sales menu, διαδρομή `/clients`.
- **Write/Create:** «+ Νέος Πελάτης», επωνυμία, email, τηλέφωνο, πόλη,
  σημειώσεις και προαιρετικό BackStage reference.
- **Read:** λίστα πραγματικών εγγραφών PostgreSQL με αναζήτηση.
- **Edit:** τροποποίηση πελάτη, F5, νέα στοιχεία παραμένουν.
- **Delete:** ασφαλής αρχειοθέτηση με επιβεβαίωση. Διατηρεί ιστορικά
  δεδομένα, Quick Log και υπάρχουσες συνδέσεις Leads.
- **Σύνδεση Lead:** μέσα από τη γραμμή του πελάτη επιλέγεται υπάρχον
  ενεργό, μη συνδεδεμένο Lead. Η σύνδεση αποθηκεύεται στη βάση και
  ελέγχεται από οργανισμό, ρόλο και FK. Δεν μεταφέρει αυτόματα
  πελάτες στο BackStage και δεν αποστέλλει μηνύματα.

## Ασφάλεια και εκδόσεις
- Τα API `/api/city/clients`, `/api/city/clients/[id]` και
  `/api/city/clients/[id]/leads` απαιτούν Better Auth session/2FA,
  membership owner/admin/sales για writes, Origin, validation και
  μοναδικά idempotency keys.
- Το edit/delete χρησιμοποιεί optimistic version checking.
- Η PostgreSQL εφαρμόζει FORCE RLS, περιορισμένα INSERT/UPDATE grants
  και audit ledger `city_crm.client_changes` που δεν τροποποιείται
  ή διαγράφεται από το web runtime.
- Το migration `0006_city_clients_crud.sql` είναι additive. Δεν
  τροποποιεί auth ή existing Leads/activities. Λειτουργεί μετά τα
  `0002`–`0005` (το release workflow εντοπίζει ποια έχουν εφαρμοστεί).
- Στο GitHub CI: Next.js TypeScript/build + πραγματικά PostgreSQL
  RLS tests για write, edit, archive, link, viewer και cross-org denial.
- Το manual GitHub CD μεταφέρει το migration, ελέγχει backup/pg_restore,
  εφαρμόζει migration μία φορά, επιβεβαιώνει grants και μετά κάνει
  Docker image release με health checks και image-only rollback.
- Rollback του image **δεν** αναιρεί database migrations ή αρχειοθετήσεις.
  Το προηγούμενο image μπορεί να μην κατανοεί τις νέες ενέργειες Clients.

## Οδηγίες αποδοχής
1. Deployment `CITY production release` μόνο μετά το πράσινο CI + merge.
2. Login/2FA → `/clients` → «+ Νέος Πελάτης», αποθήκευση και F5.
3. «Επεξεργασία», αλλαγή τηλεφώνου/πόλης, F5.
4. Δημιουργία δοκιμαστικού Lead → «Σύνδεση Lead» στον πελάτη, F5.
5. «Διαγραφή» δοκιμαστικού πελάτη, F5: δεν εμφανίζεται στη λίστα,
   αλλά ιστορικά Leads και Quick Log δεν χάνονται.

**Εκκρεμές:** πραγματική δίδρομη σύνδεση με BackStage είναι επόμενο
ξεχωριστό έργο, όχι μέρος αυτού του release.

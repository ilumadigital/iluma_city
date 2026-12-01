# ILUMA CITY — Release 2: Lead statuses + Quick Log

## Παραδοτέο
- Στη σελίδα `/leads`, η αλλαγή κατάστασης γίνεται με dropdown.
  Κάθε αλλαγή αποθηκεύεται στη PostgreSQL, με optimistic locking
  και audit event `status_change`.
- Η σελίδα `/quick-log` διαλέγει **υπάρχον** Lead, καταχωρίζει
  αποτέλεσμα `Booked`, `SMS / Email` ή `No`, προαιρετική σημείωση,
  και διαβάζει τις τελευταίες 100 εγγραφές από τη βάση.
- Μετά από refresh τα δεδομένα παραμένουν. Άλλες ενότητες του
  CITY παραμένουν demo.
- Κανένα αίτημα δεν δέχεται client-supplied user ID. Υπάρχει
  Better Auth session + 2FA + authorization membership και
  transaction-local tenant RLS context, καθώς και Origin
  + idempotency checks για writes.

## Migration / CI/CD
- Μόνο το νέο `db/migrations/0003_city_lead_status_and_quick_log.sql`
  (το 0002 υπάρχει **ήδη** στην παραγωγή).
- Προσθέτει περιορισμένο UPDATE μόνο στα πεδία
  `leads.status` / `leads.updated_at`, και SELECT στα
  `city_crm.activities`. Διατηρεί τα existing Leads και auth.
- Περιοριστική PostgreSQL policy επιτρέπει νέα activity μόνο
  από μέλος owner/admin/sales της ίδιας οργάνωσης.
- Τα RLS tests στη GitHub CI καλύπτουν viewer denial,
  status changes, activity read/write και διαχωρισμό οργανισμών.
- Το υπάρχον manual GitHub workflow `CITY production release`
  αντιγράφει το versioned migration, κάνει backup PostgreSQL
  με έλεγχο archive, εφαρμόζει το migration transactionally
  **μόνο εφόσον δεν έχει ήδη εφαρμοστεί**, επαληθεύει grants
  και έπειτα αλλάζει image. Κρατά το host Compose/secret
  ως έχουν και σε αποτυχία επιχειρεί προηγούμενο Docker image
  με το ίδιο CRM overlay.
- Image rollback δεν αναιρεί το πρόσθετο migration. Το 0003
  είναι backward-compatible με το Release 1. Το backup
  παραμένει στον Hetzner, όχι στο GitHub.

## Acceptance στο city.iluma.gr
1. Login + 2FA, άνοιγμα `/leads`.
2. Άλλαξε το `test` Lead από «Για κλήση» σε «Επανάκληση»
   και κάνε refresh — η κατάσταση παραμένει.
3. Άνοιξε `/quick-log`, επίλεξε το ίδιο Lead και πάτησε
   `Booked` με προαιρετική σημείωση.
4. Refresh: η ενέργεια παραμένει στο ιστορικό.
5. Viewer δεν μπορεί να γράψει, άλλος οργανισμός δεν
   βλέπει τα δεδομένα της ILUMA.

Ο κώδικας δεν ενεργοποιεί αυτόματα νέο deployment με merge.
Το Release 2 απαιτεί χειροκίνητη εκτέλεση του protected
GitHub Actions workflow από το `main`.

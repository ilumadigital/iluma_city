# ILUMA CITY — R6: myDATA Read-Only Connector (Phase A: live preview)

## Κανόνες

Η πηγή είναι η δωρεάν εφαρμογή `https://mydata.aade.gr/timologio`.
Το CITY χρησιμοποιεί **μόνο** το επίσημο myDATA ERP API.

- Εξωτερικά προς ΑΑΔΕ: **μόνο HTTP GET** στη σταθερή διεύθυνση
  `https://mydatapi.aade.gr/myDATA/RequestTransmittedDocs`.
- Δεν υπάρχει κώδικας για `SendInvoices`, `CancelInvoice`, οποιαδήποτε
  δήλωση πληρωμής ή χαρακτηρισμού ή άλλο αίτημα POST/PUT/PATCH/DELETE.
- Δεν χρησιμοποιούνται TAXISnet, ΓΕΜΗ ή φιλικοί κωδικοί timologio.
- Χρησιμοποιούνται μόνο **myDATA API Username** και **Subscription Key**,
  τα οποία φυλάσσονται στον Hetzner, σε αρχείο root/0600, εκτός GitHub.
- Το API key ίσως επιτρέπει writes στην ΑΑΔΕ. Η read-only προστασία
  επιβάλλεται από τον κώδικα του CITY, όχι από εξασφαλισμένο AADE scope.
- Απαγορεύονται redirects, μη ελεγχόμενα URL, απεριόριστα responses,
  entities/DTD και διαρροή credentials ή raw XML στα logs.
- Η προεπισκόπηση είναι διαθέσιμη μόνο μετά Better Auth/2FA και
  με membership **owner/admin** στην οργάνωση.
- Για το R6 η λειτουργία γράφει **ούτε στην ΑΑΔΕ ούτε στην PostgreSQL**.
  Η τοπική εισαγωγή τιμολογίων και αυτόματη δημιουργία πελατών θα
  ενεργοποιηθούν σε επόμενο βήμα μετά την πρώτη επιτυχημένη πραγματική
  ανάγνωση και επιβεβαίωση δομής παραστατικών.

## Τι περιλαμβάνει

- Νέα ενότητα Finance → `/invoices` με ημερομηνίες και κουμπί
  «Ανάγνωση από ΑΑΔΕ» (εύρος το πολύ 90 ημερών).
- `GET /api/city/mydata/preview?from=YYYY-MM-DD&to=YYYY-MM-DD`
  επιστρέφει μόνο δομημένα, φιλτραρισμένα πεδία έως 30 παραστατικών
  της πρώτης σελίδας: ΜΑΡΚ, στοιχεία εκδότη/αντισυμβαλλομένου,
  τύπο, ημερομηνία, καθαρή αξία, ΦΠΑ, σύνολο, ακυρώσεις.
- Γίνεται normalize του XML με `fast-xml-parser@5.12.1`, με
  υποστήριξη prefixes, skip counters, continuation token flag.
- Συνήθη response may include classifications/cancellations but not
  invoices. **Δεν συμπεραίνουμε ότι τα τιμολόγια του timologio
  επιστρέφονται από τα ίδια API credentials πριν το δούμε.**
- `CITY_MYDATA_READ_ENABLED=true`, `CITY_MYDATA_SYNC_ENABLED=false`
  ορίζονται από versioned overlay. Το δεύτερο flag δεν έχει writer
  implementation στην παρούσα έκδοση.

## Προαπαιτούμενα στον Hetzner

Στον host μόνο:
`/opt/iluma-city-private/.env.city-mydata`

Με permissions `root:root 0600` και δύο μεταβλητές:
`CITY_MYDATA_API_USERNAME`, `CITY_MYDATA_SUBSCRIPTION_KEY`.

**Μην ανεβάζεις ποτέ τα values σε GitHub, screenshots, συνομιλία
ή workflow logs.** Ο λογαριασμός myDATA πρέπει να είναι ο παραγωγικός
REST API user, όχι το username/password του timologio.

Το GitHub CD προσθέτει τρίτο read-only Compose overlay χωρίς να
αντικαθιστά το παραγωγικό base Compose ή τον περιορισμένο CRM role.
Επιβεβαιώνει existence/0600 του credential file και ότι το sync
flag είναι `false`. Το deploy παραμένει χειροκίνητο από protected
`main`, με health-check και image rollback.

## Αποδοχή

1. Πράσινα CI (XML fixtures, TypeScript, Next.js build).
2. Δημιουργία credential file root-only χωρίς έξοδο των μυστικών.
3. Manual GitHub release.
4. Login+2FA → `/invoices` → διαλέγουμε γνωστό διάστημα
   πρόσφατων τιμολογίων → «Ανάγνωση από ΑΑΔΕ».
5. Ελέγχουμε αν επιστρέφονται τα τιμολόγια που εκδόθηκαν
   **μέσω timologio**, τιμές και ΜΑΡΚ, χωρίς κοινοποίηση PII.
6. Έπειτα R7: τοπικό invoice ledger + dedup MARK, VAT matching
   και αυτόματη δημιουργία Clients με ελλείποντα πεδία για review.
   Ούτε στο R7 θα υπάρχει write API προς ΑΑΔΕ.

## Τεκμηρίωση

- ΑΑΔΕ: Τεχνικές προδιαγραφές ERP REST API v2.0.2
  `https://www.aade.gr/mydata/tehnikes-prodiagrafes-ekdoseis-mydata`
  (4.1.2 headers, 4.2.7 RequestTransmittedDocs, 6.2 RequestedDoc).

# CITY — Διάγνωση myDATA HTTP 200 με μη αναγνωρισμένο XML

## Τι παρατηρήθηκε

Στο πραγματικό UI `/invoices` η ΑΑΔΕ απάντησε με HTTP 200,
αλλά το CITY επέστρεψε `AADE_UNEXPECTED_RESPONSE`.
Αυτό ΔΕΝ αποδεικνύει ότι ανακτήθηκαν τιμολόγια ούτε ότι τα
credentials έχουν εγκριθεί για πρόσβαση σε συγκεκριμένη υπηρεσία.

## Γιατί χρειάζεται η αλλαγή

Σύμφωνα με τις επίσημες ERP προδιαγραφές της ΑΑΔΕ v2.0.2,
το `RequestTransmittedDocs` επιστρέφει `RequestedDoc` για δεδομένα.
Ωστόσο το myDATA μπορεί να επιστρέψει επιχειρησιακά σφάλματα
ενσωματωμένα σε XML `ResponseDoc`, ακόμη και όταν το HTTP status
της απάντησης είναι 200.

## Νέα συμπεριφορά

- `RequestedDoc` με μη υποστηριζόμενη δομή →
  `AADE_UNSUPPORTED_REQUESTED_DOC`.
- `ResponseDoc` με σφάλμα εφαρμογής → `AADE_APPLICATION_ERROR`,
  μαζί με **μόνο αριθμητικό** κωδικό ΑΑΔΕ, αν υπάρχει.
- Έγκυρο αλλά άγνωστο XML → `AADE_UNKNOWN_XML_DOCUMENT`.
- Μη έγκυρο XML / HTML gateway / περιεχόμενο άλλου τύπου →
  `AADE_NON_XML_RESPONSE`.
- HTTP codes / network / timeout / encrypted settings:
  διατηρούνται οι παλαιότερες ξεχωριστές διαγνώσεις.

**Ασφάλεια:** Ποτέ raw XML, HTTP headers, ΑΦΜ, URLs, credentials,
μηνύματα της ΑΑΔΕ ή ανεπεξέργαστα tag names σε API/console/logs.
Ο χρήστης βλέπει μόνο whitelisted κωδικό και γνωστό HTTP status.

## Τι δεν αλλάζει

- Μόνο HTTPS **GET** προς το σταθερό επίσημο URL
  `/myDATA/RequestTransmittedDocs`.
- Καμία αποστολή, έκδοση, ακύρωση ή χαρακτηρισμός στην ΑΑΔΕ.
- Καμία αλλαγή σε database schema, credentials ή permissions.
- Δεν ενεργοποιείται αυτόματη δημιουργία πελατών πριν επιβεβαιωθεί
  η επιτυχής ανάκτηση τιμολογίων.

## Επόμενο βήμα

Μετά το CI και το χειροκίνητο GitHub deployment, ο operator
πατά μία φορά «Ανάγνωση από ΑΑΔΕ» σε διάστημα με γνωστά τιμολόγια.
Στέλνει στο chat **μόνο** τον κωδικό `AADE_...`, τον τυχόν
αριθμητικό `Κωδικό σφάλματος ΑΑΔΕ` και HTTP status.
Τα secrets και οι φορολογικές εγγραφές παραμένουν στον Hetzner.

Επίσημη τεκμηρίωση: https://www.aade.gr/mydata/tehnikes-prodiagrafes-ekdoseis-mydata

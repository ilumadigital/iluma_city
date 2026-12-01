# ILUMA CITY — Διάγνωση myDATA ανάγνωσης (R7.1)

## Τι διορθώνει

Το παλιό μήνυμα «Unable to read myDATA. Confirm API credentials and access.»
εμφανιζόταν για οποιοδήποτε σφάλμα στην προεπισκόπηση, ακόμη και για
προβλήματα δικτύου, timeout, XML ή αποκρυπτογράφησης. Δεν αποδείκνυε
ότι τα API keys ήταν λανθασμένα.

Η νέα έκδοση εμφανίζει μόνο ασφαλή κατηγορία και, όταν είναι διαθέσιμο,
αριθμό HTTP status της ΑΑΔΕ. Δεν επιστρέφει raw XML, API Username,
Subscription Key, SQL errors, full request URL ή κρυπτογραφημένα secrets.

| Κωδικός | Σημασία |
| --- | --- |
| AADE_AUTH_REJECTED | HTTP 401/403: η ΑΑΔΕ δεν δέχτηκε την πρόσβαση |
| AADE_REQUEST_REJECTED | HTTP 400 κ.ά.: η ΑΑΔΕ απέρριψε το αίτημα |
| AADE_RATE_LIMITED | HTTP 429: όριο αιτημάτων |
| AADE_SERVICE_UNAVAILABLE | HTTP 5xx στην ΑΑΔΕ |
| AADE_NETWORK_UNAVAILABLE | Σύνδεση DNS/TLS/network απέτυχε από CITY |
| AADE_TIMEOUT | Η κλήση ξεπέρασε το όριο αναμονής |
| AADE_UNEXPECTED_RESPONSE | Το response δεν αναγνωρίζεται ως RequestedDoc XML |
| CITY_CREDENTIALS_UNREADABLE | Σφάλμα ανάγνωσης/αποκρυπτογράφησης local settings |
| CITY_PREVIEW_ERROR | Άλλο server-side πρόβλημα στο CITY |

Το endpoint παραμένει αποκλειστικά
`GET https://mydatapi.aade.gr/myDATA/RequestTransmittedDocs`.
Υποστηρίζεται και HTTP 204 ως κενό αποτέλεσμα χωρίς να εμφανιστεί σφάλμα.
**Δεν** υλοποιούνται POST/PUT/PATCH/DELETE προς ΑΑΔΕ και δεν προστίθεται
αυτόματος συγχρονισμός Clients σε αυτό το PR.

## Έλεγχος μετά το deployment

1. `/invoices` → ημερομηνίες στις οποίες υπάρχει γνωστό τιμολόγιο →
   «Ανάγνωση από ΑΑΔΕ».
2. Αν αποτύχει, αποστέλλουμε **μόνο** το εμφανιζόμενο
   `AADE_...` ή `CITY_...` code και τον αριθμό HTTP status.
3. Αν είναι `401/403`, ελέγχουμε χωριστά API Username/Subscription Key
   (όχι TAXISnet ή timologio password).
4. Αν η απάντηση είναι επιτυχής αλλά δεν εμφανίζει invoices,
   ελέγχουμε αν παραστατικά έκδοσης μέσω του timologio επιστρέφονται από
   την `RequestTransmittedDocs` του συγκεκριμένου API user.

Σημαντικό: τα UI στοιχεία για «αποθηκευμένα credentials» αποδεικνύουν
μόνο ότι υπάρχουν στην CITY DB, **όχι ότι εγκρίθηκαν από την ΑΑΔΕ**.

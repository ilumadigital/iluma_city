# Ιδιωτικό ILUMA City staging

Τρέχει στον υπολογιστή που έχει Bash, Git, Docker και Docker Compose. Το ίδιο script μπορεί να τρέξει σε ξεχωριστό Linux host με πρόσβαση στο αποθετήριο. Χρησιμοποιεί δικό του Docker project, PostgreSQL volume, DB roles και μυστικά. Περιέχει έναν συνθετικό πελάτη. Η εφαρμογή ακούει στο loopback και η PostgreSQL δεν δημοσιεύει θύρα στον host. Σε παλαιότερο Docker Engine έλεγξε τους περιορισμούς δημοσίευσης θυρών στο localhost πριν τη χρήση σε κοινόχρηστο δίκτυο.

## Εκκίνηση

Άνοιξε Bash σε υπολογιστή που έχει πρόσβαση στο ιδιωτικό GitHub repository και τρέξε:

```bash
git clone --branch codex/city-financial-operations --single-branch https://github.com/ilumadigital/iluma_city.git iluma-city-staging
cd iluma-city-staging
bash scripts/city-staging.sh start
```

Όρισε κωδικό όταν τον ζητήσει το CLI. Άνοιξε [localhost:3316/login](http://127.0.0.1:3316/login), μπες ως `tester@iluma.test` και ενεργοποίησε το 2FA στην **Ασφάλεια**. Το GitHub ενδέχεται να ζητήσει σύνδεση για το clone του ιδιωτικού αποθετηρίου.

Αν εγκατέστησες το staging σε ξεχωριστό SSH host, χρησιμοποίησε tunnel από τον υπολογιστή σου πριν ανοίξεις την ίδια διεύθυνση:

```bash
ssh -N -L 127.0.0.1:3316:127.0.0.1:3316 <ssh-host>
```

Η επανάληψη του `start` στο ίδιο checkout κρατά λογαριασμό και συνθετικά δεδομένα. Τα `bash scripts/city-staging.sh status` και `bash scripts/city-staging.sh stop` ελέγχουν ή παύουν το συγκεκριμένο Docker project. Η παύση διατηρεί τη βάση. Το πρώτο build χρειάζεται χώρο για τις νέες Docker images και πρόσβαση στα registry των dependencies.

## Πρώτη δοκιμή

1. Από τα **Έργα** δημιούργησε συμφωνία για τον **Δοκιμαστικό Πελάτη** με συνολικό πληρωτέο ποσό 1.000 € και δόσεις 40% και 60%.
2. Άνοιξε την προεπισκόπηση PDF και email. Μετά την οριστικοποίηση, έλεγξε ότι η πρώτη δόση έχει προτιμολόγιο 400 € και η δεύτερη περιμένει ενεργοποίηση.
3. Καταχώρισε συνθετική είσπραξη 100 € στην πρώτη δόση. Έλεγξε το υπόλοιπο των 300 € και κατέβασε την απόδειξη.

Η ιδιωτική εκκίνηση έχει κλειστές τις εξωτερικές διασυνδέσεις και την πραγματική αποστολή email. Η δοκιμή του συνδέσμου από εξωτερικό browser, του upload καταθετηρίου και της πραγματικής λήψης email χρειάζεται staging HTTPS hostname, ClamAV και ελεγχόμενο test mailbox. Ακολούθησε τις [οδηγίες οικονομικής διαχείρισης](CITY_FINANCIAL_OPERATIONS_GR.md#staging-και-δημοσίευση-συνδέσμων) αποκλειστικά με συνθετικά στοιχεία.

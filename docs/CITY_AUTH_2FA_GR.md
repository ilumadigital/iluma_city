# ILUMA CITY — Ανεξάρτητο Auth + υποχρεωτικό 2FA (χωρίς Keycloak)

**Κατάσταση:** υλοποιημένη βάση κώδικα για login / TOTP 2FA / recovery codes / απαγόρευση δημόσιων εγγραφών. **Δεν έχει αναπτυχθεί ή δοκιμαστεί με πραγματική CITY PostgreSQL**, και **δεν είναι ακόμη production release**.

## Αρχιτεκτονική

- Next.js App Router με **Better Auth 1.7.27** στο ίδιο Node.js process. **Χωρίς Keycloak, ξεχωριστό Java server ή Keycloak PostgreSQL.**
- Ξεχωριστή PostgreSQL 16 με όνομα **`iluma_city`**. Ο κώδικας **αρνείται** βάση με άλλο όνομα· ποτέ `iluma_finance` ή `keycloak_db`.
- Email/password (≥12 χαρακτήρες), **δημόσιο signup απενεργοποιημένο**, Better Auth Admin plugin για διαχείριση προσβάσεων.
- **TOTP (Authenticator)**: ενεργοποίηση από `/security`, επιβεβαίωση 6ψήφιου κωδικού πριν γίνει active, recovery codes φυλάσσονται εκτός CITY. Δεν υπάρχει SMS/email OTP provider.
- Χρήστες με ενεργό 2FA περνούν από `/two-factor` πριν δημιουργηθεί πλήρης session. Συσκευές **δεν** χαρακτηρίζονται ως trusted από το frontend.
- Κλειδώνουμε το fixture-only CRM UI μέχρι να υπάρχει authenticated session **και** `twoFactorEnabled === true`. Το `/api/city/me` εφαρμόζει αντίστοιχο **server-side** έλεγχο. Για κάθε μελλοντικό CRUD API απαιτείται επιπλέον server-side authorization (organization membership/RBAC), CSRF/origin review, audit.
- Βασικό rate limiting, 8ωρη λήξη session και 4 max PostgreSQL connections ανά app process. Δεν υπάρχουν public registrations ή κωδικοί μέσα στο GitHub.
- Η πρόσβαση `/login` και η έναρξη `/two-factor` είναι διαθέσιμες χωρίς session, όπως πρέπει. Η `/security` απαιτεί password-authenticated session.

## Πώς ξεκινάς το CITY σήμερα στον GIANNIS-WS

Για να μη διαταράξουμε το ήδη υπάρχον recovery-tools checkout, κράτησε **ξεχωριστό working copy CITY**:

```bash
cd ~
git clone --branch feat/city-auth-totp https://github.com/ilumadigital/iluma_city.git iluma-city-dev
cd ~/iluma-city-dev

# Δημιουργεί private .env.local με ισχυρά τυχαία μυστικά και ΔΕΝ τα εμφανίζει.
python3 scripts/city-local-init.py

# Ξεχωριστή CITY PostgreSQL 16 μόνο στο loopback 127.0.0.1:55432.
docker compose --env-file .env.local -f compose.city-local-db.yaml up -d

npm install --no-audit --no-fund

# Better Auth CLI χρειάζεται τα env values από το ιδιωτικό local αρχείο.
set -a
. ./.env.local
set +a

# ΜΟΝΟ στην ήδη επιβεβαιωμένη και εντελώς νέα τοπική DB iluma_city.
npm run auth:migrate

# Πρώτος admin: το CLI ζητά password στον ίδιο τον υπολογιστή.
# Χρησιμοποίησε πραγματικό προσωπικό email στο --email.
npm run auth:create-admin -- --email YOU@YOUR-DOMAIN.GR --name "ILUMA CITY Admin"

npm run dev -- --hostname 127.0.0.1
```

Άνοιξε `http://127.0.0.1:3000/login` **στον ίδιο υπολογιστή**. Σύνδεση → `/security` → σάρωση QR σε authenticator → επιβεβαίωση εξαψήφιου κωδικού → αποθήκευση recovery codes **εκτός CITY** → 12 sample CRM modules.

**Μην αντιγράψεις credentials από το Finance.** Μην αποκαλύψεις `.env.local`, TOTP QR, recovery codes ή database connection string στο ChatGPT, GitHub ή screenshots. Το `.env.local` παραμένει μη tracked με `.gitignore` και δημιουργείται με δικαιώματα `0600`.

Το dev PostgreSQL Compose έχει νέα βάση και volume, mem cap **384 MiB**, zero cloud exposure, port bound στο `127.0.0.1:55432`. Δεν σταματά ούτε χρησιμοποιεί Finance/Keycloak. Για διακοπή local development, Ctrl+C στο Next terminal. Για προσωρινή παύση της CITY DB **χωρίς διαγραφή δεδομένων**:

```bash
docker compose --env-file .env.local -f compose.city-local-db.yaml stop
```

**Σημείωση:** Εκκίνηση, migrations, admin bootstrap και 2FA σε πραγματική DB **δεν έχουν δοκιμαστεί ακόμη από τον χρήστη**. Το GitHub CI ελέγχει TypeScript και build μόνο χωρίς CITY DB. Production host/nginx/DNS παραμένουν ανέπαφα. Μόλις ολοκληρωθεί το πρώτο local login, μπορούμε να προχωρήσουμε στον σχεδιασμό επίσημου CITY deployment.

## Finance off-ramp: δύο αποφάσεις, όχι άλλοι 20 έλεγχοι

Η ανάκτηση του Finance **έχει ήδη επαληθευτεί ουσιαστικά** στο GIANNIS-WS (5 restored services, 2 PostgreSQL dumps, Keycloak PKCE PASS, cloud encrypted backup SHA-256 PASS). Το πλήρες Finance browser frontend δεν είναι υποχρεωτικό αν ο ιδιοκτήτης αποδέχεται το υπολειπόμενο recovery risk.

Πριν από **αναστρέψιμη παύση** του Finance:
- Επιβεβαίωσε ότι ο παραγωγικός Keycloak **δεν χρησιμοποιείται από BackStage, Helpdesk ή άλλα apps**. Αν χρησιμοποιείται, **δεν** τον σταματάμε μαζί με Finance.
- Πάρε **τελικό, φρέσκο, κρυπτογραφημένο Finance backup** αμέσως πριν την παύση, κράτησέ το στο GIANNIS-WS και σε ανεξάρτητο Google Drive, επαλήθευσε SHA-256 και κράτησε την passphrase ξεχωριστά.

Μετά την έγκριση του ιδιοκτήτη: πρώτα **stop και όχι delete**, κρατάμε Compose, volumes, images, DNS/Nginx config για γρήγορο rollback, παρακολουθούμε υπάρχουσες υπηρεσίες και RAM, και μόνο τότε αποφασίζουμε αν χωρά το CITY ή αν απαιτείται μεγαλύτερο VM. **Καμία παραγωγική διακοπή, διαγραφή ή DNS αλλαγή δεν έγινε από αυτή την PR.**

Το ILUMA CITY είναι **ξεχωριστό CRM**· δεν μεταφέρει ούτε αντικαθιστά τα δεδομένα ή τις λειτουργίες Finance.

### Επίσημη τεκμηρίωση

- https://better-auth.com/docs/integrations/next
- https://better-auth.com/docs/plugins/2fa
- https://better-auth.com/docs/plugins/admin
- https://better-auth.com/docs/adapters/postgresql

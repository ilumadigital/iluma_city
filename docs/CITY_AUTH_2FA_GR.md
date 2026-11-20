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

## Ξεκίνημα **μόνο τοπικά** — όχι ακόμη στον Hetzner

1. Δημιούργησε **δική σου ανεξάρτητη DB CITY** σε τοπικό PostgreSQL (όχι στον Finance PostgreSQL). Το όνομα πρέπει να είναι `iluma_city`.
2. Αντέγραψε μόνο τις **ονομασίες των ρυθμίσεων** από `.env.city.example` σε **ιδιωτικό `.env.local`** με πραγματικές δικές σου τιμές. Μη στείλεις credentials στο ChatGPT. `CITY_DATABASE_URL` πρέπει να έχει τον χρήστη και το password της ξεχωριστής CITY βάσης.
3. `BETTER_AUTH_SECRET`: τυχαίο, τουλάχιστον 32 χαρακτήρων. Κράτησέ το **σταθερό**. Η αλλαγή του ακυρώνει sessions και μπορεί να επηρεάσει TOTP secrets. Κράτησε backup αυτού του secret σε ασφαλές password manager, ξεχωριστά από το backup DB.
4. `BETTER_AUTH_URL=http://127.0.0.1:3000` για local-only development. Πριν από το public release γίνεται `https://city.iluma.gr` με TLS.
5. Προτού γίνει migration, βεβαιώσου χειροκίνητα ότι το DSN στο `.env.local` δείχνει **μόνο** στην απομονωμένη CITY DB. Τα CLI εργαλεία **μεταβάλλουν** τη βάση.

```bash
npm install
# Το Next.js διαβάζει το .env.local, αλλά το standalone Better Auth CLI
# χρειάζεται αντίστοιχες variables exported στο shell.
set -a
. ./.env.local
set +a
npx auth@1.7.27 migrate --config ./scripts/city-auth-cli.ts
# Δημιουργία ΠΡΩΤΟΥ admin μόνο από το trusted τοπικό terminal.
# Το CLI ζητά τον password διαδραστικά (μην τον βάλεις σε command flags).
npx auth@1.7.27 create-admin \
  --config ./scripts/city-auth-cli.ts \
  --email YOUR_ADMIN_EMAIL \
  --name "ILUMA CITY Admin"
npm run dev
```

Άνοιξε μόνο `http://127.0.0.1:3000/login`, κάνε login και πήγαινε στο `/security` για ενεργοποίηση TOTP. Μετά την ενεργοποίηση και αποθήκευση recovery codes, το CITY UI θα ανοίξει. **Μη χρησιμοποιήσεις το Finance password ή την Finance database.**

Για τον πρώτο admin, το CLI δεν διατηρεί plaintext password σε commands. Πρόσθετοι χρήστες δημιουργούνται αποκλειστικά από εξουσιοδοτημένους admins με Better Auth Admin API ή διαδικασία πρόσκλησης που θα ενσωματωθεί αργότερα.

**Προσοχή:** σε αυτή τη φάση δεν υπάρχει UI διαχείρισης προσκλήσεων, email reset provider ή τελικό διαχειριστικό RBAC. Μην ανεβάσεις το app δημόσια πριν γίνουν αυθεντικά DB/2FA end-to-end tests, per-organization server authorization, TLS, secure cookie/origin/session/security review και ασφαλές deployment. Το localhost-only frontend preview παραμένει διαφορετικό από παραγωγικό CRM.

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

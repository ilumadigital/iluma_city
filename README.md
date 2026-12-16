# ILUMA CITY

Το City συνδέει leads, πελάτες, συμφωνίες, εισπράξεις, έγγραφα και ανανεώσεις. Ο κώδικας στο `main` και η έκδοση που εξυπηρετεί το `city.iluma.gr` μπορεί να διαφέρουν. Η δημοσίευση γίνεται με ξεχωριστή χειροκίνητη εκτέλεση του [CITY production release](.github/workflows/city-deploy.yml).

## Ξεκίνημα

- Για δοκιμές με συνθετικά στοιχεία, PostgreSQL, Chrome και Mailpit ακολούθησε τις [οδηγίες απομονωμένου staging](docs/CITY_STAGING_GR.md). Η αυτοματοποιημένη δοκιμή Chrome εκτελείται στο GitHub Actions.
- Για τη ροή εργασίας, τις ρυθμίσεις, τις 17 δοκιμές αποδοχής και τις εξωτερικές εκκρεμότητες δες την [κατάσταση του Phase 2](docs/CITY_PHASE2_STATUS_GR.md).
- Η [οικονομική διαχείριση](docs/CITY_FINANCIAL_OPERATIONS_GR.md) καλύπτει δόσεις, PDF, τραπεζικές καταθέσεις, την πύλη πληρωμών, τη Nexi και τον worker.
- Το [API για leads](docs/CITY_WEBSITE_LEADS_API_GR.md) απαιτεί υπογεγραμμένες υποβολές από τον server του website. Η [διασύνδεση Backstage](docs/CITY_BACKSTAGE_INTEGRATION_PLAN_GR.md) παραμένει σχέδιο διασύνδεσης.
- Η εφαρμογή χρησιμοποιεί Next.js App Router, Better Auth με TOTP και ξεχωριστή PostgreSQL με περιορισμούς ανά οργανισμό και ρόλο. Η ροή τιμολογίων myDATA είναι μόνο για ανάγνωση. Η κατανομή μιας είσπραξης σε τιμολόγιο καταγράφεται στο City.

- Για τη σύνδεση του ΓΕΜΗ, δες τις [οδηγίες ενεργοποίησης](docs/CITY_GEMI_GR.md).

## Local development
```bash
npm install
npm run dev
# http://127.0.0.1:3000
```
Auth requires a separately configured CITY DB and secret; without them it **fails closed**. Refer to `docs/CITY_AUTH_2FA_GR.md` before attempting login.

## Legacy private UI preview only (Docker; not the full auth stack)
```bash
docker compose -f compose.preview.yaml up --build -d
# Tunnel with SSH if on a server; endpoint binds to 127.0.0.1:3006
```

## Safety-first next action on existing Hetzner
Upload ONLY `scripts/00_preflight_readonly.sh` and run:
```bash
bash 00_preflight_readonly.sh > finance-preflight.txt 2>&1
```
Review/redact the output before sharing. This script does not change services.

## Documentation
- `docs/PHASE_0_FEATURE_MATRIX_GR.md` – feature parity definition and acceptance criteria.
- `docs/SAFE_FINANCE_TRANSITION_GR.md` – preservation, testing, independent retirement and rollback (CITY is not a Finance data migration).
- `docs/DEPLOYMENT_GATES_GR.md` – safety gates to public deployment.
- `db/0001_city_core.sql` – draft database schema. **Never execute on existing Finance DB.**
- `docs/CITY_AUTH_2FA_GR.md` – new CITY authentication and TOTP local setup and reversible Finance retirement.

## Όρια εγκατάστασης

Κράτησε ανεξάρτητη τη βάση του CITY από το παλαιό Finance. Το αρχικό schema `db/0001_city_core.sql` είναι προσχέδιο. Το release workflow χρησιμοποιεί τις αριθμημένες migrations του `db/migrations/`. Το παλιό Recovery Kit του ILUMA CORE αφορά διαφορετική εγκατάσταση. Διατήρησε την προστασία του διαχειριστικού περιβάλλοντος και τη χωριστή έγκριση για παραγωγικές λειτουργίες.

## Πηγές και άδειες

Το Advon χρησιμοποιήθηκε ως αναφορά λειτουργικότητας. Οι άδειες γραμματοσειράς, εικονιδίων και CSS του εταιρικού περιβάλλοντος βρίσκονται στο [CORPORATE_LICENSES.txt](docs/CORPORATE_LICENSES.txt).

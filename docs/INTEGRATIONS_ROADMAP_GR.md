# ILUMA CITY — ασφαλές πλάνο διασυνδέσεων (26/11/2026)

> Scope: σχέδιο και read-only προετοιμασία. **Δεν είναι ενεργή διασύνδεση ή άδεια για production cutover.**

## Επιβεβαιωμένη κατάσταση από GitHub

- Το `ilumadigital/iluma_city` είναι Phase 0 / Next.js preview: χωρίς authentication, μόνιμο CRUD ή ζωντανή βάση.
- Το `ilumadigital/Iluma_backstage` περιέχει Express API για tickets, χρήστες και JWT login. Στον ελεγχθέντα κώδικα, `GET /api/health` δεν απαιτεί token, ενώ `GET /api/tickets` απαιτεί JWT. **Πρέπει να επιβεβαιωθεί ότι αυτός ο κώδικας είναι όντως deployed στο `backstage.iluma.gr`.**
- Η κατάσταση του VPS/production Nginx **δεν μπορεί να αποδειχθεί από τα repositories**. Το προηγούμενο private preview μπορεί να έχει προχωρήσει ανεξάρτητα από το GitHub.

## Σειρά και συμβόλαια διασυνδέσεων

| Προτεραιότητα | Σύνδεση | Source of truth | Ελάχιστο συμβόλαιο | Gate |
|---|---|---|---|---|
| P0 | CITY core | Νέα απομονωμένη CITY PostgreSQL | RBAC, secure sessions, RLS/tenant filters, audit log, migrations, backups | Auth και tenant isolation tests |
| P1 | CITY modules (Leads → Quick Log → Board → Calendar → Callbacks) | CITY | Canonical IDs, transactional writes, idempotent activity events | Ακριβώς μία καταχώριση ανά ενέργεια |
| P2 | BackStage | BackStage για tickets/μηνύματα· CITY για clients/leads | Server-to-server API, mapping `city_client_id ↔ backstage_user_id`, ticket references, restricted scopes | Deployed API audit + service identity |
| P3 | Google Calendar | CITY για εμπορικά appointments· Google για personal calendar events | Per-user OAuth2 consent, event ID mapping, webhook/poll reconciliation, conflict policy | Revocation, duplicate/retry tests |
| P4 | Email / lead forms | CITY για CRM activities | Provider send API / signed intake webhooks, normalized identifiers, event dedup | Secret management + replay protection |
| P5 | Finance providers | CITY ledger για εσωτερικές καταχωρίσεις | Signed provider webhooks → immutable ledger, reconciliation | Explicit accounting policy + Finance migration audit |

Οι παραπάνω εξωτερικές συνδέσεις είναι **προτεινόμενες**, όχι εγκατεστημένες.

## Ειδικά για BackStage

1. Διατηρούμε το BackStage ως **μοναδικό** σύστημα tickets/chats. Στο CITY αρχικά μόνο deep link και external reference.
2. Πριν από sync: επιβεβαίωση πραγματικού deployed API, TLS, endpoint permissions, ticket/account identifiers και ροής δεδομένων.
3. **Όχι** ανθρώπινο password ή JWT 7 ημερών στο frontend ή σε cron job. Προσθέτουμε service-to-service identity με short-lived credentials/scoped permission ή ειδικό read-only service token (με rotation) στο BackStage backend, μετά από έλεγχο ασφαλείας.
4. Η σύνδεση πρέπει να γίνεται από server-side connector στο CITY, όχι απευθείας από browser. Δεν αντιγράφουμε ολόκληρες συνομιλίες χωρίς ρητή ανάγκη και policy.
5. Τα πεδία `clients.backstage_reference` του draft schema δεν αποδεικνύουν συγχρονισμό. Χρειάζεται mapping table με unique constraint, timestamps και reconciliation.

## Βασικοί κανόνες δεδομένων

- Κοινά IDs `organization_id`, `client_id`, `lead_id` και `activity_id`. Ένας client μπορεί να έχει πολλά opportunities, contacts και appointments.
- Κάθε inbound event αποθηκεύεται με `provider`, `external_event_id`, `received_at`, `processed_at` και unique constraint για idempotency.
- Outbound updates περνούν από transactional outbox, με retry/backoff, dead-letter state και logs που δεν περιέχουν προσωπικά δεδομένα ή tokens.
- Όλες οι server-side ενέργειες ελέγχουν roles και organization scope. Η προστασία Nginx με Basic Auth **δεν είναι** εσωτερικό authorization.
- Στα Finance modules ξεχωρίζουμε contract value, charges, payments, outstanding και expenses. Καμία διπλή καταμέτρηση μεταξύ Home, Remaining και Year.
- Ώρα `Europe/Athens`, ποσά EUR ως integer cents, timestamps στη βάση σε UTC.

## Read-only επαλήθευση VPS

Αφού συγχρονιστεί μόνο το νέο script στο VPS (όχι auto-deploy), εκτέλεση:

```bash
cd /opt/iluma-city-private
bash scripts/01_integration_audit_readonly.sh
```

Εάν ο κώδικας βρίσκεται αλλού: `CITY_DIR=/opt/other-city-path bash scripts/01_integration_audit_readonly.sh`.

Το script εμφανίζει μόνο Git SHA/status, ονόματα σχετικών containers, ports, αποτέλεσμα Nginx syntax και HTTP status codes για τοπικό CITY και εξωτερικά CITY/BackStage. **Δεν διαβάζει .env, δεν εμφανίζει tokens και δεν τροποποιεί υπηρεσίες.** Αν το Nginx απαιτεί authentication, HTTP 401 από `city.iluma.gr` είναι αναμενόμενο.

Μην κοινοποιήσετε .env, raw Nginx configuration, Basic Auth passwords, tokens, SQL dumps ή αποτελέσματα `docker inspect` που περιέχουν secrets.

## Acceptance πριν από live API

- Authenticated session / RBAC: ένας μη αυθεντικοποιημένος χρήστης δεν μπορεί να διαβάσει CRM API.
- Tenant isolation: user A δεν βλέπει rows organization B.
- Lead event: επανυποβολή ίδιου webhook δεν διπλασιάζει activity / appointment.
- BackStage down: CITY λειτουργεί και εμφανίζει last-sync, retries χωρίς data loss.
- OAuth revoked: διακόπτεται κάθε sync και καθαρίζονται/ανακαλούνται tokens.
- Payment event: ίδιο payment reference καταχωρίζεται μόνο μία φορά στο ledger.
- Restore drill και rollback πριν από αλλαγή production domain ή μεταφορά Finance.

## Επόμενο implementation slice

Μετά τα αποτελέσματα read-only audit: απομονωμένη PostgreSQL + authentication + first end-to-end flow **Lead → Quick Log → Activity → Callback/Appointment**, με tests. Μόνο μετά ενεργοποίηση BackStage sync.

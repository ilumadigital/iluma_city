# ILUMA CITY — Επόμενο στάδιο: ασφαλές browser login test σε restored Finance

**Κατάσταση 20/11/2026:** Ο GIANNIS-WS πέρασε επιτυχώς το πλήρες, απομονωμένο smoke test `scripts/08_local_fullstack_offline_smoke.py --run`. Keycloak OIDC discovery, Finance backend OpenAPI και frontend HTML: **PASS**. Οι δύο PostgreSQL 16 βάσεις επαναφέρθηκαν χωρίς SQL errors. Το σενάριο έκανε cleanup των προσωρινών Docker resources.

**Δεν έχουμε κάνει ακόμη πραγματικό login μέσω browser.** Το smoke test ελέγχει διαθεσιμότητα υπηρεσιών, όχι πραγματική αυθεντικοποίηση/authorization, οικονομοτεχνική επαλήθευση ή πλήρη disaster recovery.

## Γιατί δεν ανοίγουμε απλώς το παλιό Finance frontend

Το production archive περιλαμβάνει frontend όπου οι τιμές `VITE_*` ενσωματώθηκαν κατά το build. Επομένως η μεταφορά του image σε άλλη συσκευή **δεν αλλάζει** αυτομάτως τις διευθύνσεις Keycloak/API. Η ανοικτή πρόσβαση σε εκείνο το frontend θα μπορούσε να οδηγήσει τον browser σε πραγματικά domains. Επίσης, το Keycloak χρησιμοποιεί issuer/hostname που πρέπει να αντιστοιχεί στις ασφαλείς test URLs, και χρειάζεται ελεγχόμενα redirect URIs του OIDC client.

- Επίσημη τεκμηρίωση: https://vite.dev/guide/env-and-mode
- Επίσημη τεκμηρίωση: https://www.keycloak.org/server/hostname
- Επίσημη τεκμηρίωση: https://www.keycloak.org/server/reverseproxy

Απαιτείται ανεξάρτητο **localhost-only** browser lab, όχι το αρχικό Compose. Θα χρησιμοποιήσει **νέα προσωρινά database volumes**, Keycloak με τοπικό issuer, frontend **χτισμένο με test-only URL configuration**, απομονωμένο backend, αποτρεπτικό outbound egress και localhost-only προωθήσεις. Θα πρέπει να επαληθευτούν και οι redirect URIs και web origins του πραγματικού αποθηκευμένου Keycloak client προτού δοκιμαστεί login. Για αποφυγή εκπλήξεων, δεν θα γίνουν login requests σε πραγματικά production domains.

## Αμέσως επόμενο βήμα — Script 12 μόνο ανάγνωσης

Το `scripts/12_browser_auth_readiness_readonly.py` διαβάζει μόνο το **τοπικό, ήδη verified** `~/iluma-finance-recovery/restore-lab` στον GIANNIS-WS και αναφέρει:

- Αν το frontend Dockerfile, npm build script, auth source files και lockfile είναι διαθέσιμα.
- Ποια από τα `VITE_API_BASE_URL`, `VITE_KEYCLOAK_URL`, `VITE_KEYCLOAK_REALM`, `VITE_KEYCLOAK_CLIENT_ID` χρησιμοποιούνται, ως ονόματα και YES/NO **χωρίς values**.
- Αν υπάρχουν ενδείξεις Keycloak SDK/login/redirect/silent-SSO/PKCE στον frontend κώδικα.
- Αν ο backend κώδικας αναφέρει Keycloak issuer/JWKS.
- Τυχόν υπολειπόμενα containers, volumes ή networks **μόνο** με `iluma.city.restore-test=true` label από τις δοκιμές (count only). Δεν κάνει Docker writes ούτε Docker cleanup.

Αντιγραφή/εκτέλεση **στον GIANNIS-WS**, όχι στον Hetzner:

```bash
cd ~/iluma-city-recovery-tools
git pull --ff-only
python3 -m py_compile scripts/12_browser_auth_readiness_readonly.py
python3 scripts/12_browser_auth_readiness_readonly.py
```

Μπορείς να στείλεις την αναφορά αυτής της εντολής, όχι όμως αρχεία πηγαίου κώδικα ή config που περιέχουν credentials, πλήρες `.env`, dumps ή πραγματικά URLs. Η αναφορά περιέχει μόνο δομικούς ελέγχους και αριθμούς.

## Απαραίτητα πριν από πραγματικό browser login

1. **Δεύτερο ανεξάρτητο αντίγραφο** των encrypted `.gpg` και `.gpg.sha256` σε ξεχωριστό failure domain με επιβεβαίωση SHA-256 — δεν έχει ακόμη επιβεβαιωθεί.
2. Κράτησε το GPG passphrase σε **ξεχωριστό password manager**. Μην το ανεβάσεις στο GitHub.
3. Έλεγξε την πραγματική auth/Keycloak client configuration σε **προσωρινή αποκλειστικά τοπική restored βάση**, χωρίς εμφάνιση client secrets, redirects, emails και προσωπικών δεδομένων.
4. Κατασκεύασε test-only frontend (χωρίς production URL constants) και εφάρμοσε test-only redirect/web-origin policy στη restored Keycloak DB, όχι στον live Keycloak.
5. Browser login, authentication callback, Finance API permission, δεδομένα/reporting και logout σε **απομονωμένο localhost-only test lab**.

**ΑΠΑΓΟΡΕΥΕΤΑΙ:** εκτέλεση `docker compose up` με το παλιό Compose, έκθεση του archived frontend σε δημόσια θύρα, αλλαγή DNS/production Keycloak/Finance, διαγραφή production volumes ή retirement. Ο Hetzner παραμένει ανέπαφος.


## ✅ Αποτέλεσμα Script 12 στον GIANNIS-WS — 20/11/2026

Ο χρήστης έτρεξε επιτυχώς το `scripts/12_browser_auth_readiness_readonly.py` στον τοπικό επαληθευμένο restore-lab. Βεβαιώθηκαν:

- Frontend source/Keycloak initializer/AuthProvider present, `npm build` και `npm dev` available, Keycloak SDK dependency και lockfile.
- Dockerfile εκθέτει ως `ARG` και `ENV` **και τις τέσσερις** `VITE_API_BASE_URL`, `VITE_KEYCLOAK_CLIENT_ID`, `VITE_KEYCLOAK_REALM`, `VITE_KEYCLOAK_URL`. Το frontend χρησιμοποιεί και τις τέσσερις, άρα απαιτεί **τοπικό rebuild**.
- Στο frontend source υπάρχουν PKCE, `login-required`, `redirectUri` και Keycloak auth integration.
- Backend source έχει Keycloak issuer, server URL, JWKS/OAuth bearer integration.
- Ανεξάρτητος έλεγχος cleanup στον τοπικό Docker: **0** restore containers, **0** restore volumes, **0** restore networks.
- Η τοπική αποκρυπτογράφηση/ανάκτηση έχει αποδείξει πέντε υπηρεσίες σε smoke test, αλλά **όχι ακόμη browser login**.
- Ανεξάρτητο δεύτερο encrypted archive copy εξακολουθεί να **μην έχει επιβεβαιωθεί**.

## Επόμενο ουσιώδες στάδιο: Script 13 — επιθεώρηση client OIDC στο restored Keycloak

Πριν ενεργοποιηθεί browser login σε `localhost`, πρέπει να επαληθεύσουμε ότι ο **αποκατεστημένος**, όχι παραγωγικός, Keycloak client που αναφέρεται στο Finance backend υπάρχει, ότι είναι ενεργός, ότι υποστηρίζει authorization-code flow/PKCE, και αν υπάρχουν ήδη οι αναγκαίες τοπικές redirect/web-origin ρυθμίσεις.

Δημιουργήθηκε `scripts/13_inspect_restored_keycloak_client_isolated.py`. **Δεν είναι απλώς read-only ως προς το τοπικό Docker**: εκκινεί **ένα προσωρινό PostgreSQL 16 container** με `--network none`, **χωρίς δημοσιευμένες θύρες, χωρίς Docker volumes**, με τη βάση αποθηκευμένη σε προσωρινό `tmpfs` (RAM). Επαναφέρει μόνο το ήδη ελεγμένο `keycloak_db` dump, εκτελεί **SELECT aggregations** και διαγράφει το container. Δεν ξεκινά Finance ή Keycloak εφαρμογές και δεν επικοινωνεί με Hetzner.

**Privacy:** Διαβάζει client/realm identifiers μόνο στη μνήμη από το τοπικό archived Compose και εμφανίζει **μόνο** YES/NO και συγκεντρωτικούς αριθμούς για flags, redirect URIs, localhost/web origins και PKCE. Δεν εκτυπώνει clients, πραγματικά redirect URLs, credentials, users, tokens ή DB records.

Στον **GIANNIS-WS**:

```bash
cd ~/iluma-city-recovery-tools
git pull --ff-only
python3 -m py_compile scripts/13_inspect_restored_keycloak_client_isolated.py
python3 scripts/13_inspect_restored_keycloak_client_isolated.py
```

Αν η εικόνα `postgres:16` δεν υπάρχει τοπικά, ο έλεγχος θα σταματήσει χωρίς να την κατεβάσει. Αν τα Keycloak table/column names διαφέρουν, θα αναφέρει `UNRECOGNIZED`, **δεν θα μαντέψει** ρυθμίσεις.

**Μέχρι τότε:** καμία browser έκθεση του παλιού frontend και καμία προσθήκη local redirect/host σε παραγωγικό Keycloak. Μετά το αποτέλεσμα 13 θα προετοιμάσουμε πραγματικό **localhost-only** lab που ξαναχτίζει το frontend με test URLs και αλλάζει μόνο την προσωρινή restored Keycloak βάση. Τα archived secrets και οικονομικά δεδομένα παραμένουν τοπικά.


## ✅ Αποτέλεσμα Script 13 — αποκατεστημένος OIDC client (GIANNIS-WS, 20/11/2026)

Ο χρήστης εκτέλεσε επιτυχώς το `scripts/13_inspect_restored_keycloak_client_isolated.py` σε **μία προσωρινή, network-none PostgreSQL 16 container με DB στη RAM**, και επέστρεψε:

| Πεδίο | Ένδειξη |
|---|---|
| Expected realm/client | FOUND (unique) |
| Client enabled | YES |
| Public browser client | YES |
| Authorization-code flow | YES |
| Implicit flow | NO |
| Redirect URIs | 1 |
| Redirects ήδη για localhost | **0** |
| Redirects με wildcard | 1 (χωρίς αποκάλυψη του URL) |
| Web origins | 1 |
| Origins ήδη για localhost | **0** |
| Origins με wildcard | 0 |
| PKCE-related client attributes | 0 |

Η επιστροφή **δεν αποτελεί απόδειξη πραγματικού login**, ούτε ότι το PKCE απουσιάζει από το JavaScript frontend. Οι native-client πολιτικές redirect δεν πρέπει να αλλάξουν στον παραγωγικό Keycloak. Η προσωρινή βάση 13 απομακρύνθηκε μετά τον έλεγχο (το script το ανέφερε).

### Ασφαλές design για browser login acceptance

**Απαραίτητες απαιτήσεις**, πριν γίνει διαθέσιμη test frontend σε browser:

1. **Μόνο στον GIANNIS-WS** και μόνο στον τοπικό Docker Unix socket. Οι παραγωγικές υπηρεσίες στον Hetzner παραμένουν ανέπαφες.
2. **Χωρίς production hostnames στις browser-visible API/auth routes**: νέο frontend build με όλες τις `VITE_*` μεταβλητές pointing σε localhost-only test origin.
3. Keycloak 26 με test-only public issuer/hostname, συμβατό backend discovery και OIDC JWT validation, που επαληθεύονται από το browser lab (όχι απλώς HTTP 200).
4. Αλλαγή redirect URIs/Web Origins **μόνο σε νέο προσωρινό restored Keycloak DB**, με αυστηρά localhost origins αντί των υπάρχοντων production values. Όχι χρήση των παλιών wildcard redirects στο test.
5. **Χωρίς δημόσιες θύρες**. Αν χρειαστεί port mapping, αποκλειστικά `127.0.0.1:hostPort:containerPort`, ποτέ `0.0.0.0`. Το Keycloak/Finance backend/PostgreSQL δεν εκτίθενται απευθείας εκτός localhost browser gateway. Καμία αποστολή SMTP, κανένα outbound Internet route για DB και εφαρμογές.
6. Test-only account/credentials στην restored, απομονωμένη Keycloak DB όπου είναι εφικτό, όχι αποστολή ευαίσθητων production credentials.
7. Startup shutdown/cleanup περιλαμβάνει μόνο τα ονομασμένα ephemeral test containers/volumes/networks/tags και διαγράφει τα τοπικά προσωρινά αρχεία build που μπορεί να περιέχουν test settings. Κρατά το original encrypted backup ανέπαφο.

**Επίσημες αναφορές:**
- https://www.keycloak.org/server/hostname (Keycloak hostname controls token issuer/browser URLs)
- https://www.keycloak.org/server/reverseproxy (proxy path/header constraints)
- https://www.keycloak.org/securing-apps/oidc-layers (redirect security)
- https://docs.docker.com/engine/network/port-publishing/ (explicit loopback publishing)
- https://vite.dev/guide/env-and-mode (Vite keys compiled into frontend bundle)

### Νέο Script 14 — read-only διερεύνηση πριν από το browser lab

Δημιουργήθηκε το `scripts/14_browser_lab_build_route_preflight_readonly.py`. Θα ελέγξει χωρίς να εμφανίσει πραγματικές τιμές, URLs ή source code:
- Προδιαγραφές frontend Keycloak login redirect/PKCE, SPA router, backend issuer/JWKS και API routing.
- Αν τα four Vite build ARGs καλύπτονται από Dockerfile.
- Αν Node/npm ή τοπικά cached Node/nginx images υπάρχουν ήδη και αν μπορεί να δεσμευθεί αποκλειστικά η τοπική θύρα `127.0.0.1:18780`.
- Αν υπάρχει ήδη local `node_modules` ή `dist`, χωρίς να επιχειρεί `npm install` ή δημόσιο network request.

Στο **GIANNIS-WS**:

```bash
cd ~/iluma-city-recovery-tools
git pull --ff-only
python3 scripts/14_browser_lab_build_route_preflight_readonly.py
```

**Το 14 είναι μόνο ανάγνωσης** ως προς source/Docker image cache (κάνει και στιγμιαίο bind/close σε 127.0.0.1 για έλεγχο θύρας). Αντίθετα, ένα **μελλοντικό πραγματικό browser lab** θα δημιουργεί local containers, θα αλλάζει αποκλειστικά δοκιμαστικές ρυθμίσεις Keycloak και ενδεχομένως θα χρειάζεται offline/frontend build. Δεν έχει υλοποιηθεί ούτε εκτελεστεί ακόμη.

**Προσοχή:** Η δεύτερη ανεξάρτητη κρυπτογραφημένη off-host αντιγραφή του Finance backup **δεν έχει επιβεβαιωθεί**. Πριν δοκιμάσουμε πραγματικό browser login και προτού ανοιχτεί local test port, να επιβεβαιωθεί.


## 20/11/2026 — Script 15 `--run` διακόπηκε με ασφάλεια στο βήμα 3/5

Η δοκιμή στον GIANNIS-WS ξεκίνησε με **Google Drive backup SHA-256 MATCH**, φόρτωσε/επαλήθευσε Keycloak + PostgreSQL image configs/RootFS, και δημιούργησε απομονωμένο PostgreSQL + network. Στο βήμα `[3/5] Replace OIDC client redirect/origin ONLY in temporary restored DB` προέκυψε SQL operation failure. Το script ζήτησε cleanup μόνο των προσωρινών resources. **Δεν έγινε εκκίνηση Keycloak και browser login**, ούτε έγινε επέμβαση στον Hetzner.

Έλεγχος κώδικα εντόπισε **πιθανό σφάλμα στον χειρισμό Keycloak SQL schema**: το προηγούμενο script έκανε `UPDATE public.client ... admin_url=NULL`, ενώ ο persisted Keycloak client field ονομάζεται `management_url`. Αυτό είναι τεχνική ένδειξη, **όχι απόδειξη του ακριβούς SQL error**, επειδή τα πραγματικά DB logs σκόπιμα δεν εμφανίζονται.

Διορθώθηκε το Script 15 ώστε να χρησιμοποιεί `management_url` και να αρνείται να αλλάξει ακόμη και προσωρινή βάση αν δεν υπάρχουν τα αναμενόμενα `client.root_url`, `client.base_url`, `client.management_url`, `realm.ssl_required`. Προστέθηκε regression test.

Πριν από οποιαδήποτε νέα εκτέλεση `--run` πρέπει να ελεγχθούν **στον GIANNIS-WS**:

```bash
cd ~/iluma-city-recovery-tools
git pull --ff-only
python3 scripts/12_browser_auth_readiness_readonly.py
python3 scripts/13_inspect_restored_keycloak_client_isolated.py
```

- Το **Script 12 είναι read-only** και επιβεβαιώνει `0` leftover recovery containers, volumes και networks μετά το cleanup (δεν αρκεί το `removal requested`).
- Το **Script 13 δημιουργεί μόνο μία προσωρινή PostgreSQL βάση στη RAM, με `--network none`**, επαναφέρει το τοπικό Keycloak dump, και εμφανίζει μόνο `PRESENT/ABSENT` για τις παραπάνω γνωστές στήλες. Δεν εμφανίζει DB records/clients/production URLs ή credentials, και αφαιρεί το container.
- **Μην κάνεις νέα εκτέλεση Script 15 --run μέχρι να επιθεωρηθεί αυτή η έξοδος.** Το Google Drive encrypted backup παραμένει user-attested & independently hash-verified, χωρίς πρόσβαση ChatGPT στον Drive λογαριασμό.

Σύνδεσμοι Keycloak SQL field evidence: https://github.com/keycloak/keycloak/issues/35723 (Keycloak `CLIENT` SQL includes `MANAGEMENT_URL`, `ROOT_URL`, `BASE_URL`).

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

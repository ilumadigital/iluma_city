#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"
stage_env="$root/.env.city-staging.local"
project=iluma-city-staging
admin_email=tester@iluma.test
stage_url=http://127.0.0.1:3316
action="${1:-start}"

fail() { printf '%s\n' "$*" >&2; exit 1; }
[[ $# -le 1 ]] || fail 'Usage: bash scripts/city-staging.sh [start|status|stop]'
case "$action" in start|status|stop) ;; *) fail 'Usage: bash scripts/city-staging.sh [start|status|stop]' ;; esac

command -v docker >/dev/null || fail 'Docker with the Compose plugin is required.'
docker info >/dev/null 2>&1 || fail 'Start Docker or use an account with access to the Docker daemon.'
docker compose version >/dev/null || fail 'The Docker Compose plugin is required.'
context="$(docker context show)"
if [[ -n "${DOCKER_CONTEXT:-}" || -z "${DOCKER_HOST:-}" ]]; then
  docker_endpoint="$(docker context inspect "$context" --format '{{.Endpoints.docker.Host}}')"
else
  docker_endpoint="$DOCKER_HOST"
fi
case "$docker_endpoint" in unix://*|npipe://*) ;; *)
  fail 'Select a local Docker context on the machine that will host staging.'
;; esac
unset COMPOSE_FILE COMPOSE_PROJECT_NAME COMPOSE_ENV_FILES COMPOSE_PROFILES

compose=(docker compose --project-name "$project" --project-directory "$root" --env-file "$stage_env" -f "$root/compose.city-staging.yaml")
if [[ "$action" != start ]]; then
  [[ -f "$stage_env" && ! -L "$stage_env" ]] || fail 'No staging installation exists in this checkout.'
  if [[ "$action" == status ]]; then
    "${compose[@]}" ps
  else
    "${compose[@]}" stop mail-worker app scanner mailpit db
  fi
  exit
fi

if [[ ! -e "$stage_env" ]]; then
  [[ ! -L "$stage_env" ]] || fail 'Unexpected staging env symlink.'
  if docker volume inspect "${project}_staging_database" >/dev/null 2>&1; then
    fail 'A staging volume already exists. Run from its original checkout so its credentials are available.'
  fi
  command -v openssl >/dev/null || fail 'OpenSSL is required to generate staging credentials.'
  (
    set -o noclobber
    printf 'CITY_STAGE_DB_PASSWORD=%s\nCITY_STAGE_AUTH_PASSWORD=%s\nCITY_STAGE_CRM_PASSWORD=%s\nCITY_STAGE_BETTER_AUTH_SECRET=%s\nCITY_STAGE_SETTINGS_KEY=%s\n' \
      "$(openssl rand -hex 32)" "$(openssl rand -hex 32)" "$(openssl rand -hex 32)" \
      "$(openssl rand -hex 32)" "$(openssl rand -hex 32)" > "$stage_env"
  )
fi
[[ -f "$stage_env" && ! -L "$stage_env" ]] || fail 'Expected a regular staging env file.'
for setting in CITY_STAGE_DB_PASSWORD CITY_STAGE_AUTH_PASSWORD CITY_STAGE_CRM_PASSWORD CITY_STAGE_BETTER_AUTH_SECRET CITY_STAGE_SETTINGS_KEY; do
  unset "$setting"
  grep -Eq "^${setting}=[a-f0-9]{64}$" "$stage_env" || fail 'The staging env file is incomplete.'
done
# Extend installations created before Mailpit without replacing their existing secrets.
command -v openssl >/dev/null || fail 'OpenSSL is required to generate staging credentials.'
for setting in CITY_STAGE_WORKER_TOKEN CITY_STAGE_PAYMENT_LINK_KEY; do
  unset "$setting"
  if ! grep -q "^${setting}=" "$stage_env"; then
    generated_secret="$(openssl rand -hex 32)"
    printf '%s=%s\n' "$setting" "$generated_secret" >> "$stage_env"
    unset generated_secret
  fi
  grep -Eq "^${setting}=[a-f0-9]{64}$" "$stage_env" || fail 'The staging mail settings are incomplete.'
done

# Reject a checkout whose credentials differ from the already attached staging DB.
# Compare the secret locally without printing it or passing it on the command line.
expected_db_password="$(sed -n 's/^CITY_STAGE_DB_PASSWORD=//p' "$stage_env")"
stage_db_container="$(docker ps -aq --filter "label=com.docker.compose.project=$project" --filter "label=com.docker.compose.service=db")"
if [[ -n "$stage_db_container" ]]; then
  attached_db_password="$(docker inspect --format '{{range .Config.Env}}{{println .}}{{end}}' "$stage_db_container" |
    sed -n 's/^POSTGRES_PASSWORD=//p')"
  [[ "$attached_db_password" == "$expected_db_password" ]] || fail 'Use the checkout that owns the existing staging containers.'
fi
unset expected_db_password attached_db_password

printf '%s\n' 'Building the City staging images…'
"${compose[@]}" --profile setup build app tools
"${compose[@]}" up -d --wait --wait-timeout 240 db

stage_sql() {
  "${compose[@]}" exec -T db psql -X -v ON_ERROR_STOP=1 --username city_stage_dba --dbname iluma_city "$@"
}
ready="$(stage_sql -Atqc "SELECT ready FROM city_staging_private.initialized")" ||
  fail 'Staging database initialization is incomplete. Inspect the staging DB logs.'
[[ "$ready" == t ]] || fail 'Staging database failed its initialization check.'

"${compose[@]}" --profile setup run --rm --no-deps tools npm run auth:migrate -- --yes
stage_sql <<'SQL'
BEGIN;
GRANT USAGE ON SCHEMA public TO city_auth_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO city_auth_runtime;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO city_auth_runtime;
COMMIT;
SQL

admin_exists="$(stage_sql -Atqc "SELECT EXISTS (SELECT 1 FROM public.\"user\" WHERE email='tester@iluma.test' AND role='admin')")"
if [[ "$admin_exists" != t ]]; then
  if [[ -t 0 ]]; then
    printf 'Choose a password for the staging-only account %s.\n' "$admin_email"
    "${compose[@]}" --profile setup run --rm --no-deps tools \
      npm run auth:create-admin -- --email "$admin_email" --name "City Staging Tester" --role admin
  elif [[ "${GITHUB_ACTIONS:-}" == true && "${CITY_STAGE_CI_PASSWORD:-}" =~ ^[a-f0-9]{36}$ ]]; then
    # CI runs on an ephemeral runner with synthetic credentials supplied as a masked environment variable.
    "${compose[@]}" --profile setup run --rm --no-deps -T -e CITY_STAGE_CI_PASSWORD tools \
      sh -c 'exec npm run auth:create-admin -- --email tester@iluma.test --name "City Staging Tester" --role admin --password "$CITY_STAGE_CI_PASSWORD"' >/dev/null
  else
    fail 'Run start in an interactive terminal to create the staging administrator.'
  fi
fi

stage_sql <<'SQL'
BEGIN;
SELECT pg_advisory_xact_lock(hashtext('iluma-city-staging-seed'));
DO $$
DECLARE
  test_org constant uuid := '8184cda9-bf44-4000-8507-7bd5365e3b58';
  test_client constant uuid := '54bab127-3b9b-4bbe-a37a-7aa076ae253a';
  test_owner text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM city_staging_private.initialized) THEN
    RAISE EXCEPTION 'Staging database marker missing';
  END IF;
  SELECT id INTO STRICT test_owner FROM public."user" WHERE email='tester@iluma.test' AND role='admin';
  INSERT INTO city_crm.organizations (id,name) VALUES (test_org,'ILUMA STAGING') ON CONFLICT DO NOTHING;
  INSERT INTO city_crm.members (organization_id,auth_user_id,role)
    VALUES (test_org,test_owner,'owner'),(test_org,'city-staging-mailer','finance') ON CONFLICT DO NOTHING;
  INSERT INTO city_crm.clients (organization_id,id,name,email,idempotency_key)
    VALUES (test_org,test_client,'Δοκιμαστικός Πελάτης','client@example.test','city-staging-demo-client')
    ON CONFLICT (organization_id,id) DO NOTHING;
  INSERT INTO city_crm.financial_bank_accounts
    (organization_id,id,name,beneficiary,iban,bic,currency,instructions)
    VALUES (test_org,'124ecdf1-baac-426c-8a3c-e783a26f0107','Δοκιμαστική τράπεζα','ILUMA STAGING',
      'GR00TEST0000000000000000000','','EUR','Εικονικός IBAN για δοκιμή. Μπορείτε να ανεβάσετε το προτιμολόγιο της σελίδας ως δοκιμαστικό PDF.')
    ON CONFLICT DO NOTHING;
END $$;
COMMIT;
SQL

if [[ "${GITHUB_ACTIONS:-}" == true && "${CITY_CI_LEAD_KEY:-}" =~ ^[0-9a-f]{64}$ && "${CITY_CI_SUMMARY_KEY:-}" =~ ^[0-9a-f]{64}$ ]]; then
  stage_sql <<'SQL'
BEGIN;
INSERT INTO city_crm.members (organization_id,auth_user_id,role)
 VALUES ('8184cda9-bf44-4000-8507-7bd5365e3b58','city-staging-leads','sales') ON CONFLICT DO NOTHING;
UPDATE city_crm.clients SET backstage_reference='bs:aaaaaaaaaaaaaaaaaaaaaaaa:'||id::text
 WHERE organization_id='8184cda9-bf44-4000-8507-7bd5365e3b58' AND id='54bab127-3b9b-4bbe-a37a-7aa076ae253a';
COMMIT;
SQL
  compose+=(-f "$root/compose.city-ci-integrations.yaml")
fi

"${compose[@]}" up -d --wait --wait-timeout 120 app scanner mailpit mail-worker
printf '\nCity staging: %s/login\nMailpit: http://127.0.0.1:8025\nΛογαριασμός: %s\nΜετά τη σύνδεση, ενεργοποίησε το 2FA από τη σελίδα Ασφάλεια.\n' "$stage_url" "$admin_email"

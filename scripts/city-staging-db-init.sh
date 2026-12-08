#!/usr/bin/env bash
# Sourced by the PostgreSQL entrypoint for the dedicated staging volume.
# A subshell keeps the entrypoint shell and its options independent.
(
  set -Eeuo pipefail
  : "${CITY_STAGE_AUTH_PASSWORD:?missing staging auth password}"
  : "${CITY_STAGE_CRM_PASSWORD:?missing staging CRM password}"
  [[ "${POSTGRES_USER:-}" == city_stage_dba && "${POSTGRES_DB:-}" == iluma_city ]] ||
    { echo 'Expected the City staging database.' >&2; exit 1; }

  psql -X -v ON_ERROR_STOP=1 --username city_stage_dba --dbname iluma_city <<'SQL'
\getenv stage_auth_password CITY_STAGE_AUTH_PASSWORD
\getenv stage_crm_password CITY_STAGE_CRM_PASSWORD
BEGIN;
CREATE ROLE city_auth_runtime NOLOGIN NOSUPERUSER NOBYPASSRLS;
CREATE ROLE city_crm_runtime NOLOGIN NOSUPERUSER NOBYPASSRLS;
CREATE ROLE city_auth_app LOGIN NOSUPERUSER NOBYPASSRLS PASSWORD :'stage_auth_password' IN ROLE city_auth_runtime;
CREATE ROLE city_crm_app LOGIN NOSUPERUSER NOBYPASSRLS PASSWORD :'stage_crm_password' IN ROLE city_crm_runtime;
REVOKE ALL ON DATABASE iluma_city FROM PUBLIC;
GRANT CONNECT ON DATABASE iluma_city TO city_auth_runtime,city_crm_runtime;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
COMMIT;
SQL

  migrations=(/city-staging/migrations/*.sql)
  for migration in "${migrations[@]}"; do
    psql -X -v ON_ERROR_STOP=1 --username city_stage_dba --dbname iluma_city --file "$migration"
  done

  psql -X -v ON_ERROR_STOP=1 --username city_stage_dba --dbname iluma_city <<'SQL'
CREATE SCHEMA city_staging_private AUTHORIZATION city_stage_dba;
CREATE TABLE city_staging_private.initialized (ready boolean NOT NULL CHECK (ready));
INSERT INTO city_staging_private.initialized VALUES (true);
SQL
)

#!/usr/bin/env python3
"""ILUMA CITY 13: isolated, temporary Keycloak OIDC client policy inspection.

GIANNIS-WS only. Recreates Keycloak Postgres DB in ONE temporary container
with --network none, --tmpfs DB files, ZERO published ports and no volumes.
Reads the expected realm+client from the restored local Compose *in memory*.
Prints aggregated flags/counts only: never prints client IDs, credentials,
redirect values, usernames, records, SQL content, or environment values.
Cleans the new container on success/failure. Does not run Finance/Keycloak.
"""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import sys
import time

DEFAULT_LAB = Path.home() / "iluma-finance-recovery" / "restore-lab"


def cmd(args: list[str], *, data: bytes | None = None, timeout: int = 40,
        allow_failure: bool = False) -> subprocess.CompletedProcess[bytes]:
    try:
        result = subprocess.run(
            args, input=data, capture_output=True, timeout=timeout, check=False)
    except (OSError, subprocess.TimeoutExpired):
        raise RuntimeError("Local Docker/PG operation did not complete (raw error withheld).") from None
    if result.returncode != 0 and not allow_failure:
        raise RuntimeError("Local Docker/PG operation failed (raw output withheld).")
    return result


def local_docker_only() -> None:
    host = os.environ.get("DOCKER_HOST", "")
    if host and not host.startswith("unix://"):
        raise RuntimeError("Refusing non-local DOCKER_HOST.")
    ctx = cmd(["docker", "context", "show"]).stdout.decode().strip()
    uri = cmd(["docker", "context", "inspect", ctx,
               "--format", "{{.Endpoints.docker.Host}}"]).stdout.decode().strip()
    if not uri.startswith("unix://"):
        raise RuntimeError("Refusing non-local Docker context.")
    cmd(["docker", "info"], timeout=30)


def keycloak_client_from_local_archive(lab: Path) -> tuple[str, str]:
    root = lab / "opt" / "iluma-finance"
    try:
        config = json.loads(cmd([
            "docker", "compose", "--project-directory", str(root),
            "--env-file", str(root / ".env"),
            "--file", str(root / "docker-compose.yml"),
            "config", "--format", "json",
        ], timeout=45).stdout)
    except ValueError:
        raise RuntimeError("Could not safely parse archived local Compose.") from None
    backend = (config.get("services") or {}).get("finance-backend") or {}
    env = backend.get("environment") or {}
    if not isinstance(env, dict):
        raise RuntimeError("Archived backend environment format unexpected.")
    realm, client = str(env.get("KEYCLOAK_REALM") or ""), str(env.get("KEYCLOAK_CLIENT_ID") or "")
    if not realm or not client or len(realm) > 256 or len(client) > 256:
        raise RuntimeError("Archived realm/client configuration incomplete.")
    return realm, client


def literal(value: str) -> str:
    # Only use fixed, fully quoted SQL string literals; no SQL identifiers
    # from user input are interpolated.
    if "\x00" in value or len(value) > 256:
        raise ValueError("Unsupported SQL value.")
    return "'" + value.replace("'", "''") + "'"


def psql(container: str, query: str, *, json_result: bool = False,
         timeout: int = 45) -> str:
    result = cmd(
        ["docker", "exec", "-i", container, "psql", "-X", "-U", "postgres",
         "-d", "keycloak_db", "-qAt", "-v", "ON_ERROR_STOP=1", "-f", "-"],
        data=(query + "\n").encode(), timeout=timeout
    )
    return result.stdout.decode("utf-8", errors="replace").strip()


def db_columns(container: str, table: str) -> set[str]:
    data = psql(container,
                "SELECT column_name FROM information_schema.columns "
                "WHERE table_schema='public' AND table_name=" +
                literal(table) + " ORDER BY column_name;")
    return set(filter(None, data.splitlines()))


def count(container: str, sql: str) -> int:
    value = psql(container, sql)
    if not re.fullmatch(r"\d+", value):
        raise RuntimeError("Expected numeric aggregate from Keycloak PostgreSQL.")
    return int(value)


def inspect_client(container: str, realm: str, client_name: str) -> None:
    print("=== RESTORED KEYCLOAK CLIENT POLICY (COUNTS AND YES/NO ONLY) ===")
    realm_cols = db_columns(container, "realm")
    client_cols = db_columns(container, "client")
    if not {"id", "name"}.issubset(realm_cols) or not {
        "id", "realm_id", "client_id"
    }.issubset(client_cols):
        print("Keycloak realm/client DB schema: UNRECOGNIZED")
        print("No guess about login readiness will be made.")
        return

    filter_sql = (
        " FROM public.client c JOIN public.realm r ON r.id=c.realm_id "
        "WHERE r.name=" + literal(realm) + " AND c.client_id=" + literal(client_name)
    )
    matches = count(container, "SELECT count(*)" + filter_sql + ";")
    print("Restored expected realm/client combination:",
          "FOUND (unique)" if matches == 1 else
          "MISSING" if matches == 0 else "AMBIGUOUS")
    if matches != 1:
        print("AUTHORIZATION GATE: STOP — local client identification unresolved.")
        return

    # Fixed metadata labels only; never reveal SQL row data or credentials.
    # This validates the exact archived Keycloak schema before Script 15 writes.
    for column in ("root_url", "base_url", "management_url", "admin_url"):
        print("Restored client SQL field " + column + ":",
              "PRESENT" if column in client_cols else "ABSENT")
    print("Restored realm SQL field ssl_required:",
          "PRESENT" if "ssl_required" in realm_cols else "ABSENT")
    if {"root_url", "base_url", "management_url"}.issubset(client_cols):
        print("Script 15 updated localhost client SQL schema: COMPATIBLE")
    else:
        print("Script 15 updated localhost client SQL schema: NOT YET COMPATIBLE")
    if "enabled" in client_cols:
        enabled = count(container, "SELECT count(*)" + filter_sql + " AND c.enabled=true;")
        print("Client enabled in restored realm:", "YES" if enabled == 1 else "NO")
    if "public_client" in client_cols:
        public = count(container, "SELECT count(*)" + filter_sql + " AND c.public_client=true;")
        print("Client is public (browser SPA suitable):", "YES" if public == 1 else "NO")
    if "standard_flow_enabled" in client_cols:
        standard = count(
            container, "SELECT count(*)" + filter_sql +
            " AND c.standard_flow_enabled=true;")
        print("OIDC authorization-code flow enabled:", "YES" if standard == 1 else "NO")
    if "implicit_flow_enabled" in client_cols:
        implicit = count(
            container, "SELECT count(*)" + filter_sql +
            " AND c.implicit_flow_enabled=true;")
        print("OIDC implicit flow enabled:", "YES" if implicit == 1 else "NO")

    client_id_sql = "(SELECT c.id" + filter_sql + ")"
    specs = [
        ("redirect_uris", "Redirect URIs"),
        ("web_origins", "Web Origins"),
    ]
    for table, label in specs:
        cols = db_columns(container, table)
        if not {"client_id", "value"}.issubset(cols):
            print(label + " table/columns: UNRECOGNIZED; cannot infer allowed targets.")
            continue
        sub = " FROM public." + table + " WHERE client_id=" + client_id_sql
        total = count(container, "SELECT count(*)" + sub + ";")
        loopback = count(
            container, "SELECT count(*)" + sub +
            " AND value ~* '^https?://(localhost|127[.]0[.]0[.]1|[a-z0-9-]+[.]localhost)([:/]|$)';"
        )
        wildcard = count(
            container, "SELECT count(*)" + sub +
            " AND (value='*' OR value LIKE '%*%');"
        )
        print(label + " entries:", total)
        print(label + " loopback/localhost entries:", loopback)
        print(label + " wildcard-containing entries:", wildcard)
        print(label + " local-browser readiness:",
              "POSSIBLE (still requires exact URL check)" if loopback else
              "NOT CONFIGURED FOR LOCALHOST")
    attrs = db_columns(container, "client_attributes")
    if {"client_id", "name"}.issubset(attrs):
        number = count(
            container,
            "SELECT count(*) FROM public.client_attributes "
            "WHERE client_id=" + client_id_sql +
            " AND lower(name) LIKE '%pkce%';"
        )
        print("Client PKCE-related attribute entries:", number)
    else:
        print("Client PKCE attribute table/columns: UNRECOGNIZED")

    print("Local browser redirect/issuer matches: NOT YET TESTED.")
    print("No Keycloak data, credentials or original redirect URLs were printed.")


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Keycloak browser OIDC policy: local ephemeral DB only")
    parser.add_argument("--lab", type=Path, default=DEFAULT_LAB)
    args = parser.parse_args()
    lab = args.lab.expanduser().resolve(strict=True)
    if not (lab / ".ILUMA_CITY_RESTORE_LAB").is_file():
        raise RuntimeError("Verified restore lab marker missing.")
    dump = lab / "sql" / "keycloak-postgres-keycloak_db.dump"
    if not dump.is_file() or dump.stat().st_size == 0:
        raise RuntimeError("Keycloak PG custom dump unavailable.")

    local_docker_only()
    realm, client_name = keycloak_client_from_local_archive(lab)
    print("=== KEYCLOAK OIDC POLICY RESTORE LAB: ISOLATED LOCAL DOCKER ===")
    print("Local Docker Unix socket: confirmed")
    print("Secret realm/client identifiers: loaded privately; NOT displayed")
    print("Network mode: none | host ports: zero | DB storage: temporary RAM")
    print("This test creates ONE temporary Postgres container (no Docker volumes).")

    container = "iluma-city-auth-policy-" + secrets.token_hex(6)
    existing = cmd(["docker", "container", "inspect", container],
                   timeout=10, allow_failure=True)
    if existing.returncode == 0:
        raise RuntimeError("Temporary container name already exists; refusing replacement.")
    made = False
    try:
        # Pre-existing image only: no accidental pulling or tag collisions.
        image = cmd(["docker", "image", "inspect", "--format",
                     "{{.Id}}", "postgres:16"], timeout=15)
        if not image.stdout.strip().startswith(b"sha256:"):
            raise RuntimeError("Local postgres:16 image unavailable.")
        made = True
        cmd([
            "docker", "run", "--detach", "--pull=never", "--name", container,
            "--network", "none", "--memory", "512m",
            "--label", "iluma.city.restore-test=true",
            "--tmpfs", "/var/lib/postgresql/data:rw,nosuid,noexec,size=512m",
            "-e", "POSTGRES_DB=keycloak_db",
            "-e", "POSTGRES_HOST_AUTH_METHOD=trust",
            "postgres:16",
        ], timeout=90)
        print("Temporary PostgreSQL 16 container started.")
        for _ in range(60):
            status = cmd(
                ["docker", "exec", container, "pg_isready", "-U", "postgres",
                 "-d", "keycloak_db"], timeout=10, allow_failure=True)
            if status.returncode == 0:
                break
            time.sleep(1)
        else:
            raise RuntimeError("Temporary PostgreSQL did not become ready.")
        print("Restoring local Keycloak DB schema/data into ephemeral RAM...")
        with dump.open("rb") as stream:
            try:
                proc = subprocess.run(
                    [
                        "docker", "exec", "-i", container,
                        "pg_restore", "-U", "postgres", "-d", "keycloak_db",
                        "--no-owner", "--no-acl", "--exit-on-error",
                        "--single-transaction",
                    ],
                    stdin=stream, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                    timeout=240, check=False
                )
            except (OSError, subprocess.TimeoutExpired):
                raise RuntimeError("Private restore did not finish (raw error withheld).") from None
        if proc.returncode != 0:
            raise RuntimeError("Private Keycloak DB restore failed (raw error withheld).")
        print("Ephemeral Keycloak DB restore: PASS")
        inspect_client(container, realm, client_name)
    finally:
        if made:
            cmd(["docker", "rm", "--force", container],
                timeout=40, allow_failure=True)
            print("Temporary auth-policy container removal requested.")
    print("KEYCLOAK AUTH POLICY INVENTORY COMPLETE — No production systems changed.")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as exc:
        # No raw Docker/PostgreSQL stderr, SQL or environment values.
        print("AUTH POLICY TEST STOPPED: " + str(exc), file=sys.stderr)
        sys.exit(1)

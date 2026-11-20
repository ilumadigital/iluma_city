#!/usr/bin/env python3
"""ILUMA CITY / 08: isolated LOCAL smoke-recovery of the archived five Finance services.

Runs ONLY against a local Docker Unix socket. Uses new temporary containers,
volumes and an --internal network with ZERO published ports. Does not run
the original Compose, cannot reach public SMTP/Keycloak services, and does
not alter the Hetzner server. Deletes ONLY resources created by this script.
The restored source .env / database records remain confidential.
"""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import re
import secrets
import socket
import subprocess
import sys
import tempfile
import time
import tarfile
from urllib.parse import quote, urlsplit

from recovery_image_tags import make_local_tagged_archive

DEFAULT_LAB = Path.home() / "iluma-finance-recovery" / "restore-lab"
REQUIRED = {
    "finance-postgres", "keycloak-postgres", "keycloak",
    "finance-backend", "finance-frontend"
}
IMAGE_FILE = "finance-and-keycloak-images.tar"

def run(args: list[str], *, timeout: int = 120, input_file=None,
        capture: bool = True, check: bool = True) -> subprocess.CompletedProcess:
    # Never print the command: it may include config paths (or secret arguments).
    try:
        result = subprocess.run(
            args, stdin=input_file, capture_output=capture, timeout=timeout,
            check=False
        )
    except (OSError, subprocess.TimeoutExpired):
        raise RuntimeError("Local operation could not finish. No secret output included.") from None
    if check and result.returncode != 0:
        raise RuntimeError("Local command failed (details withheld to protect archived data).")
    return result

def local_docker_only() -> None:
    host = os.environ.get("DOCKER_HOST", "")
    if host and not host.startswith("unix://"):
        raise RuntimeError("DOCKER_HOST is not a local Unix socket.")
    context = run(["docker", "context", "show"]).stdout.decode().strip()
    endpoint = run([
        "docker", "context", "inspect", context,
        "--format", "{{.Endpoints.docker.Host}}"
    ]).stdout.decode().strip()
    if not endpoint.startswith("unix://"):
        raise RuntimeError("Docker context is not a local Unix socket.")
    run(["docker", "info"], timeout=30)
    print("Local Docker Unix socket: verified")

def compose_config(project: Path) -> dict:
    proc = run([
        "docker", "compose", "--project-directory", str(project),
        "--env-file", str(project / ".env"),
        "--file", str(project / "docker-compose.yml"),
        "config", "--format", "json",
    ], timeout=30)
    try:
        obj = json.loads(proc.stdout)
    except (ValueError, TypeError):
        raise RuntimeError("Could not parse the archived Compose config safely.") from None
    services = obj.get("services", {})
    if not REQUIRED.issubset(services):
        raise RuntimeError("One or more expected Finance services missing.")
    return services

def env_map(service: dict) -> dict[str, str]:
    env = service.get("environment") or {}
    if not isinstance(env, dict):
        raise RuntimeError("Expected resolved Compose environment map.")
    return {str(k): str(v) for k, v in env.items() if v is not None}

def needed(env: dict[str, str], *names: str) -> tuple[str, ...]:
    vals = tuple(env.get(n, "") for n in names)
    if not all(vals):
        raise RuntimeError("Archived Compose is missing required database/auth configuration.")
    return vals

def postgres_env(service: dict, expected_db: str) -> dict[str, str]:
    e = env_map(service)
    user, passwd, dbname = needed(e, "POSTGRES_USER", "POSTGRES_PASSWORD", "POSTGRES_DB")
    if dbname != expected_db:
        raise RuntimeError("Archived database name mismatch; refusing to run.")
    return {"POSTGRES_USER": user, "POSTGRES_PASSWORD": passwd, "POSTGRES_DB": dbname}

def image_manifest(lab: Path) -> dict[str, str]:
    path = lab / "meta" / "running-images.tsv"
    mapping = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        parts = line.split("\t")
        if len(parts) != 3:
            raise RuntimeError("Unexpected image inventory format.")
        name, _tag, image_id = parts
        if not re.fullmatch(r"sha256:[0-9a-f]{64}", image_id):
            raise RuntimeError("Unexpected image ID format.")
        mapping[name] = image_id
    if not REQUIRED.issubset(mapping):
        raise RuntimeError("Missing a running image ID from the recovery archive.")
    return mapping

def construct_backend_env(services: dict, finance_db: dict, kc_db: dict) -> dict[str, str]:
    original = env_map(services["finance-backend"])
    realm, client_id = needed(original, "KEYCLOAK_REALM", "KEYCLOAK_CLIENT_ID")
    original_url = original.get("DATABASE_URL", "")
    try:
        db_scheme = urlsplit(original_url).scheme
    except ValueError:
        db_scheme = ""
    if db_scheme not in ("postgresql", "postgres", "postgresql+asyncpg",
                         "postgresql+psycopg", "postgresql+psycopg2"):
        raise RuntimeError("Unsupported Finance DATABASE_URL driver; requires explicit review.")
    db_url = (
        db_scheme + "://" +
        quote(finance_db["POSTGRES_USER"], safe="") + ":" +
        quote(finance_db["POSTGRES_PASSWORD"], safe="") +
        "@finance-postgres:5432/iluma_finance"
    )
    # Allowlist rather than copying SMTP, external domains, or unrelated tokens.
    allowed = {
        "KEYCLOAK_ADMIN", "KEYCLOAK_ADMIN_USERNAME",
        "KEYCLOAK_ADMIN_PASSWORD", "KEYCLOAK_ADMIN_CLIENT_ID",
        "KEYCLOAK_CLIENT_ID", "KEYCLOAK_REALM",
    }
    result = {k: v for k, v in original.items() if k in allowed}
    result.update({
        **finance_db,
        "DATABASE_URL": db_url,
        "KEYCLOAK_SERVER_URL": "http://keycloak:8080",
        "KEYCLOAK_ISSUER": "http://keycloak:8080/realms/" + quote(realm, safe=""),
        "KEYCLOAK_DB": kc_db["POSTGRES_DB"],
        "KEYCLOAK_DB_USER": kc_db["POSTGRES_USER"],
        "KEYCLOAK_DB_PASSWORD": kc_db["POSTGRES_PASSWORD"],
        "APP_DOMAIN": "localhost",
        "API_DOMAIN": "localhost",
        "AUTH_DOMAIN": "localhost",
        "BACKEND_CORS_ORIGINS": '["http://localhost"]',
        "VITE_API_BASE_URL": "http://finance-backend:8000",
        "VITE_KEYCLOAK_URL": "http://keycloak:8080",
        "VITE_KEYCLOAK_REALM": realm,
        "VITE_KEYCLOAK_CLIENT_ID": client_id,
        # No real SMTP account or hostname is passed to this lab.
        "SMTP_HOST": "127.0.0.1",
        "SMTP_PORT": "1",
        "SMTP_USERNAME": "",
        "SMTP_PASSWORD": "",
        "SMTP_FROM_EMAIL": "restore-test@example.invalid",
        "SMTP_FROM_NAME": "Restore Test",
        "SMTP_USE_TLS": "false",
        "SMTP_USE_SSL": "false",
    })
    return result

def make_keycloak_env(kc_db: dict) -> dict[str, str]:
    return {
        "KC_DB": "postgres",
        "KC_DB_URL": "jdbc:postgresql://keycloak-postgres:5432/keycloak_db",
        "KC_DB_USERNAME": kc_db["POSTGRES_USER"],
        "KC_DB_PASSWORD": kc_db["POSTGRES_PASSWORD"],
        "KC_HTTP_ENABLED": "true",
        "KC_HOSTNAME": "http://keycloak:8080",
        "KC_HOSTNAME_STRICT": "false",
        "KC_HEALTH_ENABLED": "true",
        "KC_METRICS_ENABLED": "false",
        "JAVA_OPTS_KC_HEAP": "-XX:MaxRAMPercentage=65",
    }

def write_env(path: Path, variables: dict[str, str]) -> None:
    # Environment values may contain punctuation, but not line breaks/NULs.
    with path.open("x", encoding="utf-8") as f:
        os.chmod(path, 0o600)
        for k, v in variables.items():
            if not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", k):
                raise RuntimeError("Unexpected environment variable name.")
            if any(c in v for c in ("\n", "\r", "\x00")):
                raise RuntimeError("Multiline secret in env; refusing unsafe serialization.")
            f.write(k + "=" + v + "\n")

def docker_exec(container: str, argv: list[str], *, stdin_path: Path | None = None,
                timeout: int = 120) -> None:
    with stdin_path.open("rb") if stdin_path else open(os.devnull, "rb") as fd:
        run(["docker", "exec", "-i", container, *argv], timeout=timeout, input_file=fd)

def wait_postgres(container: str) -> None:
    for _ in range(60):
        proc = run(["docker", "exec", container, "sh", "-c",
                    'pg_isready -U "$POSTGRES_USER" -d "$POSTGRES_DB"'],
                   timeout=10, check=False)
        if proc.returncode == 0:
            return
        time.sleep(1)
    raise RuntimeError("Temporary PostgreSQL service did not become ready.")

def restore_db(container: str, path: Path) -> None:
    docker_exec(container, [
        "sh", "-c",
        'exec pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" '
        '--no-owner --no-acl --exit-on-error --single-transaction'
    ], stdin_path=path, timeout=180)
    print("  Database restored without SQL error.")

def is_running(container: str) -> bool:
    proc = run(["docker", "inspect", "-f", "{{.State.Running}}", container],
               timeout=10, check=False)
    return proc.returncode == 0 and proc.stdout.strip() == b"true"

def probe_via_backend(container: str, url: str, *, required_field: str = "",
                      expected_value: str = "") -> bool:
    # Probe from inside backend container (on the isolated Docker network).
    code = (
        "import json,sys,urllib.request\n"
        "u=sys.argv[1]\n"
        "try:\n"
        "  with urllib.request.urlopen(u,timeout=3) as r:\n"
        "    code=r.status\n"
        "    if code!=200: sys.exit(1)\n"
        "    if len(sys.argv)>2 and sys.argv[2]:\n"
        "      data=json.load(r)\n"
        "      if sys.argv[2] not in data: sys.exit(1)\n"
        "      if len(sys.argv)>3 and sys.argv[3] and data[sys.argv[2]]!=sys.argv[3]: sys.exit(1)\n"
        "except Exception:\n"
        "  sys.exit(1)\n"
    )
    proc = run(["docker", "exec", container, "python3", "-c", code,
                url, required_field, expected_value], timeout=15, check=False)
    return proc.returncode == 0

def offline_egress_blocked(container: str) -> bool:
    code = (
        "import socket,sys\n"
        "try:\n"
        " s=socket.create_connection(('1.1.1.1',443), timeout=2)\n"
        " s.close()\n"
        " sys.exit(1)\n"
        "except OSError:\n"
        " sys.exit(0)\n"
    )
    return run(["docker", "exec", container, "python3", "-c", code],
               timeout=10, check=False).returncode == 0

def main() -> int:
    parser = argparse.ArgumentParser(description="Offline Finance/Keycloak restore smoke test")
    parser.add_argument("--lab", type=Path, default=DEFAULT_LAB)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--preflight", action="store_true", help="No Docker writes")
    mode.add_argument("--run", action="store_true", help="Start temporary isolated Docker stack")
    args = parser.parse_args()

    lab = args.lab.expanduser().resolve(strict=True)
    project = lab / "opt" / "iluma-finance"
    if not (lab / ".ILUMA_CITY_RESTORE_LAB").is_file():
        raise RuntimeError("Missing archive verification marker from script 04.")
    if not (project / "docker-compose.yml").is_file() or not (project / ".env").is_file():
        raise RuntimeError("Recovered source/Compose missing.")
    for p in (
        lab / "sql" / "finance-postgres-iluma_finance.dump",
        lab / "sql" / "keycloak-postgres-keycloak_db.dump",
        lab / "images" / IMAGE_FILE,
        project / "keycloak" / "themes",
    ):
        if not p.exists():
            raise RuntimeError("A required archive component is missing.")

    local_docker_only()
    services = compose_config(project)
    archived_images = image_manifest(lab)
    finance_db = postgres_env(services["finance-postgres"], "iluma_finance")
    kc_db = postgres_env(services["keycloak-postgres"], "keycloak_db")
    kc_orig = env_map(services["keycloak"])
    for original_key, expected in (
        ("KC_DB_USERNAME", kc_db["POSTGRES_USER"]),
        ("KC_DB_PASSWORD", kc_db["POSTGRES_PASSWORD"]),
    ):
        if kc_orig.get(original_key) != expected:
            raise RuntimeError("Keycloak database authentication settings do not match its PostgreSQL service.")
    kc_original_url = kc_orig.get("KC_DB_URL", "")
    if not ("keycloak-postgres" in kc_original_url and "keycloak_db" in kc_original_url):
        raise RuntimeError("Unexpected Keycloak database URL; requires manual review.")
    backend_env = construct_backend_env(services, finance_db, kc_db)
    kc_env = make_keycloak_env(kc_db)
    print("Archive, database credentials, image IDs and local Docker context: validated")
    print("Network plan: Docker internal bridge; no published ports; no external SMTP.")
    print("Data plan: two unique, disposable PostgreSQL volumes; 5 isolated containers.")
    print("Frontend may still contain Vite compile-time PRODUCTION URLs; it is NOT exposed.")
    # Read only TAR member names: never print image metadata, refs or secrets.
    with tarfile.open(lab / "images" / IMAGE_FILE, mode="r:") as source_tar:
        source_names = {m.name.removeprefix("./") for m in source_tar.getmembers()}
    dual_format = "oci-layout" in source_names and "index.json" in source_names
    print("Docker archive uses dual OCI/Docker format:", "YES" if dual_format else "NO")
    print("Private tagged copy will use Docker manifest.json, not OCI layout index.")
    if args.preflight:
        print("PREFLIGHT PASS — no Docker resources changed.")
        return 0

    ident = secrets.token_hex(5)
    network = "iluma-city-recovery-" + ident
    containers = {name: "iluma-city-recovery-" + name + "-" + ident for name in REQUIRED}
    volumes = {
        "finance-postgres": "iluma_city_recovery_finance_" + ident,
        "keycloak-postgres": "iluma_city_recovery_keycloak_" + ident,
    }
    created_containers: list[str] = []
    created_volumes: list[str] = []
    created_tags: list[str] = []
    created_network = False
    # Unique, collision-resistant local tags. Never use original production tags.
    tags = {
        name: "localhost/iluma-city-recovery-" + ident + "/" + name + ":snapshot"
        for name in REQUIRED
    }
    images = tags
    with tempfile.TemporaryDirectory(prefix=".iluma-city-test-", dir=str(lab.parent)) as folder:
        workspace = Path(folder)
        os.chmod(workspace, 0o700)
        envpaths: dict[str, Path] = {}
        for name, vals in (
            ("finance-postgres", finance_db),
            ("keycloak-postgres", kc_db),
            ("keycloak", kc_env),
            ("finance-backend", backend_env),
        ):
            p = workspace / (name + ".env")
            write_env(p, vals)
            envpaths[name] = p

        try:
            print("[1/6] Build private temporary tags and import archived images locally...")
            # The 2026-11-18 backup used `docker save` by IMAGE ID, not repo:tag.
            # Docker Engine 29 containerd can import tagless images without making
            # the old SHA-256 config IDs visible. Instead build a SECOND, ephemeral
            # Docker-save TAR with unique local tags. Original backup stays intact.
            tagged_tar = workspace / "finance-and-keycloak-tagged-private.tar"
            fingerprints = make_local_tagged_archive(
                lab / "images" / IMAGE_FILE, tagged_tar, archived_images, tags
            )
            for tag in tags.values():
                existing = run(["docker", "image", "inspect", tag],
                               timeout=30, check=False)
                if existing.returncode == 0:
                    raise RuntimeError("Refusing to replace an existing local Docker image tag.")
            # Own only these brand-new names. Also clean them up on import failure.
            created_tags.extend(tags.values())
            load_result = run(["docker", "image", "load", "--input", str(tagged_tar)],
                              timeout=900, check=False)
            if load_result.returncode != 0:
                details = (load_result.stderr or b"").decode(errors="replace").lower()
                if "no space left" in details:
                    cause = "local Docker image store lacks free space"
                elif "permission denied" in details:
                    cause = "local Docker image store permissions"
                elif "unsupported" in details or "not supported" in details:
                    cause = "unsupported local Docker image format"
                elif "checksum" in details or "digest" in details:
                    cause = "image layer or digest mismatch"
                elif "manifest" in details or "invalid tar" in details:
                    cause = "Docker manifest or TAR import error"
                else:
                    cause = "unclassified Docker image load failure (raw logs hidden)"
                raise RuntimeError("Tagged Docker image load failed: " + cause)
            for name, tag in tags.items():
                inspected = run(["docker", "image", "inspect", tag],
                                timeout=30, check=False)
                if inspected.returncode != 0:
                    raise RuntimeError("Imported Docker tag not visible in local image store: " + name)
                try:
                    data = json.loads(inspected.stdout)[0]
                    fingerprint = (
                        data.get("Os"), data.get("Architecture"),
                        tuple((data.get("RootFS") or {}).get("Layers") or [])
                    )
                except (ValueError, KeyError, IndexError, TypeError, AttributeError):
                    raise RuntimeError("Cannot verify local image RootFS fingerprint.") from None
                if fingerprint != fingerprints[name]:
                    raise RuntimeError("Local image content verification failed for " + name)
            print("  Five temporary local tags verified by Linux platform and RootFS layers.")
            print("  No original Docker image IDs required; source backup unmodified.")

            print("[2/6] Create isolated Docker internal bridge and disposable volumes...")
            run(["docker", "network", "create", "--internal", "--driver", "bridge",
                 "--label", "iluma.city.restore-test=true", network])
            created_network = True
            for vol in volumes.values():
                run(["docker", "volume", "create",
                     "--label", "iluma.city.restore-test=true", vol])
                created_volumes.append(vol)

            def launch(name: str, *, memory: str, mount: list[str] | None = None,
                       command: list[str] | None = None) -> None:
                argv = [
                    "docker", "run", "--detach", "--pull=never", "--name", containers[name],
                    "--network", network, "--network-alias", name,
                    "--label", "iluma.city.restore-test=true",
                    "--memory", memory,
                ]
                if name in envpaths:
                    argv += ["--env-file", str(envpaths[name])]
                for item in mount or []:
                    argv += ["--mount", item]
                argv += [images[name], *(command or [])]
                created_containers.append(containers[name])
                run(argv, timeout=90)

            print("[3/6] Initialize two separate local PostgreSQL 16 clusters...")
            for name in ("finance-postgres", "keycloak-postgres"):
                launch(name, memory="384m", mount=[
                    "type=volume,source=" + volumes[name] + ",target=/var/lib/postgresql/data"
                ])
                wait_postgres(containers[name])
                path = lab / "sql" / (
                    "finance-postgres-iluma_finance.dump" if name == "finance-postgres"
                    else "keycloak-postgres-keycloak_db.dump"
                )
                restore_db(containers[name], path)

            print("[4/6] Start restored Keycloak image with LOCAL database and hostname...")
            launch("keycloak", memory="1400m", mount=[
                "type=bind,source=" + str(project / "keycloak" / "themes") +
                ",target=/opt/keycloak/themes,readonly"
            ], command=["start-dev"])

            print("[5/6] Start Finance backend and archived frontend in the isolated network...")
            launch("finance-backend", memory="768m")
            launch("finance-frontend", memory="256m")

            if not offline_egress_blocked(containers["finance-backend"]):
                raise RuntimeError("Unexpected outbound connectivity detected. Refusing smoke test.")
            print("  Public IPv4 outbound connectivity: BLOCKED, as required.")

            print("[6/6] Health probes from INSIDE the isolated network...")
            realm = backend_env["KEYCLOAK_REALM"]
            targets = [
                ("Keycloak OIDC discovery",
                 "http://keycloak:8080/realms/" + quote(realm, safe="") +
                 "/.well-known/openid-configuration", "issuer",
                 backend_env["KEYCLOAK_ISSUER"]),
                ("Finance backend FastAPI OpenAPI", "http://finance-backend:8000/openapi.json", "openapi", ""),
                ("Finance frontend static HTML", "http://finance-frontend/", "", ""),
            ]
            failed: list[str] = []
            for label, url, field, expected_value in targets:
                passed = False
                for _ in range(45):
                    if not all(is_running(containers[n]) for n in
                               ("keycloak", "finance-backend", "finance-frontend")):
                        break
                    if probe_via_backend(containers["finance-backend"], url,
                                         required_field=field,
                                         expected_value=expected_value):
                        passed = True
                        break
                    time.sleep(2)
                print("  " + label + ": " + ("PASS" if passed else "NOT READY"))
                if not passed:
                    failed.append(label)
            if failed:
                raise RuntimeError("One or more full-stack smoke probes failed: " +
                                   ", ".join(failed))
            print("OFFLINE FIVE-SERVICE SMOKE TEST PASS.")
            print("Not a browser login test or original DB roles/grants verification.")
        finally:
            print("Cleaning ONLY this test's temporary containers, volumes and network...")
            for container in reversed(created_containers):
                run(["docker", "rm", "--force", container], timeout=30, check=False)
            for vol in reversed(created_volumes):
                run(["docker", "volume", "rm", vol], timeout=30, check=False)
            if created_network:
                run(["docker", "network", "rm", network], timeout=30, check=False)
            for tag in reversed(created_tags):
                # All tags were checked absent before import. Remove ONLY those
                # brand-new names; shared image layer cache may remain in Docker.
                run(["docker", "image", "rm", tag], timeout=45, check=False)
            print("No production Docker resources or source-host services were touched.")
            print("Temporary recovery image tags removed; shared Docker layer cache may remain.")
    return 0

if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as exc:
        # Avoid printing subprocess stderr / container logs: they can contain secrets.
        print("RESTORE SMOKE TEST STOPPED: " + str(exc), file=sys.stderr)
        sys.exit(1)

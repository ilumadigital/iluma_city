#!/usr/bin/env python3
"""12 / ILUMA Finance — local READ-ONLY browser-login readiness profile.

Examines the restored source tree without printing any file contents,
URLs, tokens, credentials, account names, realm names, client IDs, or secrets.
Checks LOCAL Docker leftovers by label, never changing Docker state.
Must run on GIANNIS-WS; it does not contact production.
"""
from __future__ import annotations

import json
import os
from pathlib import Path
import re
import subprocess
import sys

LAB = Path.home() / "iluma-finance-recovery" / "restore-lab"
PROJECT = LAB / "opt" / "iluma-finance"
FRONT = PROJECT / "frontend"
BACK = PROJECT / "backend"

FRONT_SOURCE_SUFFIXES = (".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs")
VITE_KEYS = {
    "VITE_API_BASE_URL",
    "VITE_KEYCLOAK_URL",
    "VITE_KEYCLOAK_REALM",
    "VITE_KEYCLOAK_CLIENT_ID",
}
AUTH_FILES = {
    "keycloak_initializer": "src/auth/keycloak.js",
    "auth_provider": "src/auth/AuthProvider.jsx",
}
REGEX_FLAGS = {
    "references_import_meta_env": r"import\s*\.\s*meta\s*\.\s*env",
    "keycloak_sdk_instantiation": r"\bnew\s+Keycloak\s*\(|\bKeycloak\s*\(",
    "keycloak_init_method": r"\.init\s*\(",
    "keycloak_login_method": r"\.login\s*\(",
    "oidc_redirect_uri_setting": r"\bredirectUri\b|\bredirect_uri\b",
    "pkce_setting": r"\bpkceMethod\b|\bcode_challenge\b",
    "silent_sso_setting": r"\bsilentCheckSsoRedirectUri\b|\bcheck-sso\b",
    "login_required_setting": r"\blogin-required\b",
}
PATTERN = {key: re.compile(value, re.IGNORECASE) for key, value in REGEX_FLAGS.items()}
VITE_RE = re.compile(r"\bVITE_[A-Z0-9_]+\b")
ARG_RE = re.compile(r"^\s*ARG\s+([A-Za-z_][A-Za-z0-9_]*)", re.MULTILINE)
ENV_RE = re.compile(r"^\s*ENV\s+([A-Za-z_][A-Za-z0-9_]*)", re.MULTILINE)


def safe_read_text(path: Path, max_bytes: int = 2_000_000) -> str:
    # Do not follow symlinks from an untrusted extracted source tree.
    if path.is_symlink() or not path.is_file():
        return ""
    if path.stat().st_size > max_bytes:
        return ""
    return path.read_text(encoding="utf-8", errors="replace")


def docker_local_context() -> bool:
    host = os.environ.get("DOCKER_HOST", "")
    if host and not host.startswith("unix://"):
        return False
    try:
        p = subprocess.run(["docker", "context", "show"],
                           stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                           timeout=10, check=False)
        if p.returncode:
            return False
        context = p.stdout.decode(errors="replace").strip()
        p = subprocess.run([
            "docker", "context", "inspect", context,
            "--format", "{{.Endpoints.docker.Host}}"
        ], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
            timeout=10, check=False)
        return p.returncode == 0 and p.stdout.startswith(b"unix://")
    except (FileNotFoundError, subprocess.TimeoutExpired, OSError):
        return False


def local_label_count(command: list[str]) -> int | None:
    if not docker_local_context():
        return None
    try:
        p = subprocess.run(command, stdout=subprocess.PIPE,
                           stderr=subprocess.DEVNULL, timeout=15, check=False)
        if p.returncode:
            return None
        return len([x for x in p.stdout.splitlines() if x.strip()])
    except (OSError, subprocess.TimeoutExpired):
        return None


def main() -> int:
    print("=== FINANCE RESTORE — BROWSER LOGIN PREPARATION (READ ONLY) ===")
    if not (LAB / ".ILUMA_CITY_RESTORE_LAB").is_file():
        raise RuntimeError("Verified, local restore lab marker missing.")
    if not (FRONT / "Dockerfile").is_file() or not (FRONT / "package.json").is_file():
        raise RuntimeError("Archived frontend Dockerfile/package.json missing.")
    if not (BACK / "app").is_dir():
        raise RuntimeError("Archived backend source missing.")

    print("RESTORE archive marker:", "present")
    print("Frontend source folder:", "present" if (FRONT / "src").is_dir() else "missing")
    print("Archived frontend built dist directory:",
          "present" if (FRONT / "dist").is_dir() else "not present")
    print("Separate .env.production file exists:",
          "yes" if (FRONT / ".env.production").is_file() else "no")
    print("Separate .env.local file exists:",
          "yes" if (FRONT / ".env.local").is_file() else "no")

    try:
        package = json.loads(safe_read_text(FRONT / "package.json"))
    except (json.JSONDecodeError, TypeError):
        raise RuntimeError("Archived frontend package.json cannot be parsed.") from None
    scripts = package.get("scripts", {})
    dependencies = {}
    dependencies.update(package.get("dependencies") or {})
    dependencies.update(package.get("devDependencies") or {})
    print("Frontend npm build script declared:", bool(scripts.get("build")))
    print("Frontend npm dev script declared:", bool(scripts.get("dev")))
    print("Keycloak JS dependency declared:",
          any(x in dependencies for x in ("keycloak-js", "@react-keycloak/web")))
    print("OIDC client dependency declared:",
          any(x in dependencies for x in ("oidc-client-ts", "react-oidc-context")))
    print("Dependency lockfile present:", any((FRONT / name).is_file()
          for name in ("package-lock.json", "pnpm-lock.yaml", "yarn.lock", "bun.lockb")))

    print()
    print("=== FRONTEND BUILD-TIME CONFIG — KEY NAMES ONLY ===")
    dockerfile = safe_read_text(FRONT / "Dockerfile")
    declared_args = set(ARG_RE.findall(dockerfile)) & VITE_KEYS
    declared_env = set(ENV_RE.findall(dockerfile)) & VITE_KEYS
    for name in sorted(VITE_KEYS):
        print(name + ":",
              "Dockerfile ARG" if name in declared_args else "no Dockerfile ARG",
              "|", "Dockerfile ENV" if name in declared_env else "no Dockerfile ENV")
    print("Frontend Dockerfile has multi-stage build:",
          len(re.findall(r"^\s*FROM\s+", dockerfile, re.MULTILINE)) > 1)

    print()
    print("=== AUTHENTICATION SOURCE FEATURES — NO SOURCE PRINTED ===")
    source_files: list[Path] = []
    root = FRONT / "src"
    if root.is_dir():
        for path in root.rglob("*"):
            if not path.is_symlink() and path.is_file() and path.suffix in FRONT_SOURCE_SUFFIXES:
                if path.stat().st_size <= 2_000_000:
                    source_files.append(path)
    print("Frontend source files inspected:", len(source_files))
    joined = "\n".join(safe_read_text(p) for p in source_files)
    referenced = set(VITE_RE.findall(joined)) & VITE_KEYS
    for name in sorted(VITE_KEYS):
        print("Frontend source references " + name + ":",
              "YES" if name in referenced else "NO")
    for name, relpath in AUTH_FILES.items():
        p = FRONT / relpath
        print("Auth source file " + name + ":",
              "present" if p.is_file() and not p.is_symlink() else "missing")
    for label, pattern in PATTERN.items():
        print("Frontend " + label + ":",
              "YES" if pattern.search(joined) else "NO")

    # We cannot guarantee an archived production build omits its old URLs.
    # Report only presence of hardcoded HTTP URLs in the recovered source.
    hardcoded_http_literals = len(re.findall(r"https?://", joined, re.IGNORECASE))
    print("Source HTTP(S) literal occurrences (no values):", hardcoded_http_literals)

    print()
    print("=== BACKEND AUTH/CONFIG SIGNALS ===")
    backend_files = [p for p in (BACK / "app").rglob("*.py")
                     if not p.is_symlink() and p.is_file() and p.stat().st_size <= 2_000_000]
    combined = "\n".join(safe_read_text(p) for p in backend_files)
    print("Backend Python files inspected:", len(backend_files))
    for label, pattern in {
        "references_KEYCLOAK_ISSUER": r"KEYCLOAK_ISSUER",
        "references_KEYCLOAK_SERVER_URL": r"KEYCLOAK_SERVER_URL",
        "references_JWKS_or_well_known": r"\bjwks\b|\\.well-known/openid-configuration",
        "references_OAuth_bearer": r"OAuth2PasswordBearer|HTTPBearer|oauth2",
    }.items():
        print("Backend " + label + ":",
              "YES" if re.search(pattern, combined, re.IGNORECASE) else "NO")

    print()
    print("=== TEMPORARY DOCKER LAB RESIDUALS (LOCAL, READ ONLY) ===")
    if not docker_local_context():
        print("Local Docker Unix context: UNAVAILABLE — no Docker queries attempted")
    else:
        print("Local Docker Unix context: confirmed")
        for label, cmd in (
            ("Temporary restore containers",
             ["docker", "ps", "-a", "--filter",
              "label=iluma.city.restore-test=true", "--format", "{{.ID}}"]),
            ("Temporary restore volumes",
             ["docker", "volume", "ls", "--filter",
              "label=iluma.city.restore-test=true", "--format", "{{.Name}}"]),
            ("Temporary restore networks",
             ["docker", "network", "ls", "--filter",
              "label=iluma.city.restore-test=true", "--format", "{{.ID}}"]),
        ):
            count = local_label_count(cmd)
            print(label + ":", count if count is not None else "unavailable")

    print()
    print("=== GATES FOR NEXT AUTHENTICATED BROWSER TEST ===")
    print("Browser-accessible issuer and safe localhost redirect URIs: NOT YET VERIFIED")
    print("Restored Keycloak client settings and user login flow: NOT YET VERIFIED")
    print("Frontend bundle rebuilt with local test URLs only: NOT YET VERIFIED")
    print("Second independent encrypted backup copy: NOT YET CONFIRMED")
    print("No production URL, customer record, credential or source content was printed.")
    print("BROWSER AUTH READINESS PROFILE COMPLETE — NO SERVICES OR FILES CHANGED")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as exc:
        # Intentionally do not include filesystem names or raw parsing data here.
        print("READ-ONLY AUTH PROFILE STOPPED: " + str(exc), file=sys.stderr)
        sys.exit(1)

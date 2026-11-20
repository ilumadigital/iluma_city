#!/usr/bin/env python3
"""ILUMA CITY / 14: READ-ONLY local browser-lab build & route preflight.

Checks archived Finance frontend/backend/auth source structurally, local
development tooling and whether a loopback-only browser port is available.
No network requests, installs, Docker writes, file changes, or secret output.
Never prints source snippets, real hostnames, path values, credentials or IDs.
"""
from __future__ import annotations

import json
import os
from pathlib import Path
import re
import socket
import subprocess
import sys

LAB = Path.home() / "iluma-finance-recovery" / "restore-lab"
ROOT = LAB / "opt" / "iluma-finance"
FRONT = ROOT / "frontend"
BACK = ROOT / "backend"
PORT = 18780


def read(path: Path, limit: int = 2_000_000) -> str:
    if path.is_symlink() or not path.is_file() or path.stat().st_size > limit:
        return ""
    return path.read_text(encoding="utf-8", errors="replace")


def find_paths(root: Path, suffixes: tuple[str, ...]) -> list[Path]:
    if not root.is_dir():
        return []
    return [
        p for p in root.rglob("*")
        if p.is_file() and not p.is_symlink()
        and p.suffix.lower() in suffixes and p.stat().st_size <= 1_000_000
    ]


def found(source: str, pattern: str) -> str:
    return "YES" if re.search(pattern, source, re.IGNORECASE | re.MULTILINE) else "NO"


def version_kind(cmd: str, arg: str = "--version") -> str:
    try:
        p = subprocess.run(
            [cmd, arg], timeout=8, capture_output=True, check=False
        )
        return "AVAILABLE" if p.returncode == 0 else "UNAVAILABLE"
    except (OSError, subprocess.TimeoutExpired):
        return "UNAVAILABLE"


def local_docker_only() -> bool:
    host = os.environ.get("DOCKER_HOST", "")
    if host and not host.startswith("unix://"):
        return False
    try:
        ctx = subprocess.run(["docker", "context", "show"],
                             capture_output=True, timeout=10, check=False)
        if ctx.returncode:
            return False
        name = ctx.stdout.decode(errors="replace").strip()
        p = subprocess.run([
            "docker", "context", "inspect", name,
            "--format", "{{.Endpoints.docker.Host}}"
        ], capture_output=True, timeout=10, check=False)
        return p.returncode == 0 and p.stdout.startswith(b"unix://")
    except (OSError, subprocess.TimeoutExpired):
        return False


def available_local_images() -> None:
    if not local_docker_only():
        print("Docker context: NOT VERIFIED AS LOCAL (will not query images)")
        return
    print("Docker context: LOCAL Unix socket")
    for key in ("postgres:16", "nginx:alpine", "node:22", "node:20"):
        # No pulling, no tags or image IDs printed. Names here are public.
        try:
            p = subprocess.run([
                "docker", "image", "inspect", key,
                "--format", "{{.Id}}",
            ], capture_output=True, timeout=15, check=False)
            is_present = p.returncode == 0 and bool(p.stdout.strip())
        except (OSError, subprocess.TimeoutExpired):
            is_present = False
        print("Local image " + key + ":", "AVAILABLE" if is_present else "NOT CACHED")


def browser_port_available() -> str:
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as test:
            test.bind(("127.0.0.1", PORT))
            return "AVAILABLE"
    except OSError:
        return "IN USE / UNAVAILABLE"


def main() -> int:
    print("=== 14 / BROWSER LOGIN LAB SOURCE + BUILD PREFLIGHT (READ ONLY) ===")
    if not (LAB / ".ILUMA_CITY_RESTORE_LAB").is_file():
        raise RuntimeError("Verified restore lab marker is missing.")
    if not (FRONT / "src").is_dir() or not (BACK / "app").is_dir():
        raise RuntimeError("Frontend or backend source tree missing.")
    if not (FRONT / "package.json").is_file():
        raise RuntimeError("Frontend npm package configuration missing.")

    frontend = find_paths(FRONT / "src", (".js", ".jsx", ".ts", ".tsx", ".mjs"))
    backend = find_paths(BACK / "app", (".py",))
    combined_front = "\n".join(read(p) for p in frontend)
    combined_back = "\n".join(read(p) for p in backend)
    auth_keycloak = read(FRONT / "src" / "auth" / "keycloak.js")
    auth_provider = read(FRONT / "src" / "auth" / "AuthProvider.jsx")
    dockerfile = read(FRONT / "Dockerfile")
    package = json.loads(read(FRONT / "package.json"))
    if not isinstance(package, dict):
        raise RuntimeError("Invalid frontend package structure.")
    scripts = package.get("scripts") or {}
    print("Archived frontend source files:", len(frontend))
    print("Archived backend Python files:", len(backend))
    print("Frontend build entry point:", "YES" if scripts.get("build") else "NO")
    print("Frontend npm lockfile:", "YES" if any(
        (FRONT / k).is_file() for k in ("package-lock.json", "pnpm-lock.yaml", "yarn.lock")
    ) else "NO")

    print()
    print("=== FRONTEND LOGIN FLOW FEATURES ===")
    print("Dedicated Keycloak init source:", "YES" if auth_keycloak else "NO")
    print("Dedicated AuthProvider source:", "YES" if auth_provider else "NO")
    for label, pattern in (
        ("PKCE explicitly S256 in source", r"pkceMethod\s*:\s*['\x22]S256['\x22]"),
        ("Keycloak init invokes login-required", r"['\x22]login-required['\x22]"),
        ("Uses window.location for redirect", r"window\s*\.\s*location"),
        ("Explicit redirect URI option", r"\bredirectUri\s*:"),
        ("Keycloak JS adapter reference", r"\bkeycloak-js\b"),
        ("Calls auth.updateToken", r"\.updateToken\s*\("),
        ("Invokes auth.logout", r"\.logout\s*\("),
        ("Has Vite public asset URL handling", r"import\s*\.\s*meta\s*\.\s*env"),
        ("Uses BrowserRouter", r"\bBrowserRouter\b|\bcreateBrowserRouter\b"),
        ("Uses HashRouter", r"\bHashRouter\b|\bcreateHashRouter\b"),
        ("Uses a service worker", r"\bserviceWorker\b|\bregisterSW\b"),
    ):
        print(label + ":", found(combined_front, pattern))

    # Count hardcoded absolute HTTP URLs without revealing their content.
    print("Frontend hardcoded HTTP(S) URL literals:", len(re.findall(
        r"https?://[a-z0-9]", combined_front, re.IGNORECASE
    )))
    print("Frontend references API base VITE key:",
          found(combined_front, r"\bVITE_API_BASE_URL\b"))
    print("Frontend references Keycloak URL VITE key:",
          found(combined_front, r"\bVITE_KEYCLOAK_URL\b"))
    print("Frontend Docker build ARGs for all four VITE keys:", "YES" if all(
        re.search(r"^\s*ARG\s+" + re.escape(k) + r"\b", dockerfile, re.MULTILINE)
        for k in ("VITE_API_BASE_URL", "VITE_KEYCLOAK_URL",
                  "VITE_KEYCLOAK_REALM", "VITE_KEYCLOAK_CLIENT_ID")
    ) else "NO")

    print()
    print("=== BACKEND TOKEN VALIDATION / ROUTING SIGNALS ===")
    for label, pattern in (
        ("KEYCLOAK_ISSUER used", r"\bKEYCLOAK_ISSUER\b"),
        ("KEYCLOAK_SERVER_URL used", r"\bKEYCLOAK_SERVER_URL\b"),
        ("JWKS key discovery references", r"\bjwks\b|\\.well-known"),
        ("OIDC JWT issuer verification references", r"verify_iss|options=\s*\{[^}]*verify_iss|issuer="),
        ("FastAPI root app defined", r"\bFastAPI\s*\("),
        ("FastAPI router prefixes configured", r"\bAPIRouter\s*\(|include_router\s*\("),
        ("CORS middleware configured", r"\bCORSMiddleware\b"),
        ("OAuth bearer token extraction", r"\bHTTPBearer\b|\bOAuth2PasswordBearer\b"),
    ):
        print(label + ":", found(combined_back, pattern))

    print()
    print("=== LOCAL BUILD & LOOPBACK RESOURCES ===")
    print("Node.js on workstation:", version_kind("node"))
    print("npm on workstation:", version_kind("npm"))
    print("Docker on workstation:", version_kind("docker"))
    print("Loopback-only TCP port " + str(PORT) + ":", browser_port_available())
    available_local_images()
    print("Existing built frontend dist:", "YES" if (FRONT / "dist").is_dir() else "NO")
    print("Existing frontend node_modules:",
          "YES" if (FRONT / "node_modules").is_dir() else "NO")
    print("Frontend cache .npm directory:",
          "YES" if (Path.home() / ".npm").is_dir() else "NO")

    print()
    print("=== SECURITY / READINESS GATES ===")
    print("Local Keycloak redirect URLs: MISSING (confirmed by script 13)")
    print("Local Keycloak web origins: MISSING (confirmed by script 13)")
    print("Frontend rebuilt with test-only URLs: NOT YET")
    print("Restored Keycloak client modified inside temporary DB: NOT YET")
    print("Real browser authenticated login: NOT YET")
    print("Second independent encrypted backup copy: NOT YET CONFIRMED")
    print("No URLs, credentials, IDs, source code or Docker image contents printed.")
    print("PREFLIGHT 14 COMPLETE — NO FILES, DOCKER RESOURCES OR NETWORKS CHANGED.")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as exc:
        print("PREFLIGHT 14 STOPPED: " + str(exc), file=sys.stderr)
        sys.exit(1)

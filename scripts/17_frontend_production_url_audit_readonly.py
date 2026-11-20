#!/usr/bin/env python3
"""17 / Read-only audit of archived Finance frontend before any isolated rebuild.

On GIANNIS-WS only. Does not print URLs, source snippets, private filenames,
environment values, account data or credentials; does not install packages,
run build tools, contact networks, start Docker or change any files.
"""
from __future__ import annotations

import json
from pathlib import Path
import re
import sys
from urllib.parse import urlsplit

LAB = Path.home() / "iluma-finance-recovery" / "restore-lab"
FRONT = LAB / "opt" / "iluma-finance" / "frontend"
SOURCE_EXTENSIONS = {".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs", ".html", ".css", ".scss"}
SOURCE_LIMIT = 2_000_000
LOCK_LIMIT = 20_000_000
URL_RE = re.compile(r"(?<![A-Za-z0-9])(?:https?|wss?)://[^\s<>\x22\x27\x60\\]+", re.I)
PROTO_RELATIVE_RE = re.compile(r"(?<!:)//[a-z0-9][a-z0-9.-]*\.[a-z]{2,}", re.I)
WORKER_RE = re.compile(r"navigator\s*\.\s*serviceWorker\s*\.\s*register\s*\(|\bregisterSW\s*\(", re.I)
NETWORK_CALL_RE = re.compile(r"\b(?:fetch|axios)\s*\(|\baxios\s*\.\s*(?:get|post|put|patch|delete)\s*\(|\bnew\s+WebSocket\s*\(|\bEventSource\s*\(", re.I)
SW_ASSET_RE = re.compile(r"(?:^|/)(?:sw|service-worker)\.(?:js|mjs)$", re.I)
VITE_KEYS = ("VITE_API_BASE_URL", "VITE_KEYCLOAK_URL", "VITE_KEYCLOAK_REALM", "VITE_KEYCLOAK_CLIENT_ID")
LOOPBACK_HOSTS = {"127.0.0.1", "localhost", "::1"}
LIFECYCLE_HOOKS = ("preinstall", "install", "postinstall", "prepare", "prebuild", "postbuild")


def safe_read(path: Path, limit: int) -> str:
    if path.is_symlink() or not path.is_file() or path.stat().st_size > limit:
        raise RuntimeError("Required archived source is unavailable or unsafe.")
    return path.read_text(encoding="utf-8", errors="replace")


def audit_paths(front: Path) -> list[Path]:
    files: set[Path] = set()
    for directory in (front / "src", front / "public"):
        if not directory.is_dir() or directory.is_symlink():
            continue
        for p in directory.rglob("*"):
            if not p.is_symlink() and p.is_file() and p.suffix.lower() in SOURCE_EXTENSIONS:
                files.add(p)
    for name in ("index.html", "vite.config.js", "vite.config.ts",
                 "vite.config.mjs", "vite.config.mts"):
        p = front / name
        if p.is_file() and not p.is_symlink():
            files.add(p)
    return sorted(files)


def classify_url(value: str) -> str:
    try:
        parsed = urlsplit(value.rstrip(".,);"))
        host = (parsed.hostname or "").lower()
        if not host:
            return "unknown"
        if parsed.username or parsed.password:
            return "credential"
        return "loopback" if host in LOOPBACK_HOSTS else "nonlocal"
    except ValueError:
        return "unknown"


def audit(front: Path) -> dict[str, int | bool]:
    if front.is_symlink() or not (front / "src").is_dir():
        raise RuntimeError("Archived frontend source tree missing.")
    try:
        package = json.loads(safe_read(front / "package.json", SOURCE_LIMIT))
        scripts = package["scripts"]
        if not isinstance(scripts, dict) or not isinstance(scripts.get("build"), str):
            raise ValueError
    except (ValueError, TypeError, KeyError):
        raise RuntimeError("Archived npm build script unavailable.") from None

    source_files = audit_paths(front)
    results: dict[str, int | bool] = {
        "source_files": 0, "loopback_urls": 0, "nonlocal_urls": 0,
        "unknown_urls": 0, "credential_urls": 0, "files_with_nonlocal_urls": 0,
        "protocol_relative": 0, "network_calls": 0, "service_worker_registration": 0,
        "service_worker_asset": 0, "vite_keys_used": 0,
        "npm_lifecycle_hooks": sum(k in scripts for k in LIFECYCLE_HOOKS),
        "npm_build_shell_or_network": bool(re.search(
            r"\b(?:curl|wget|npx|ssh|scp|netcat|bash|sh|git|npm|pnpm|yarn)\b",
            scripts["build"], re.I)),
        "lockfile_present": False, "lockfile_remote_packages": 0, "env_files": 0,
    }
    joined_source = []
    for path in source_files:
        code = safe_read(path, SOURCE_LIMIT)
        results["source_files"] = int(results["source_files"]) + 1
        results["protocol_relative"] = int(results["protocol_relative"]) + len(PROTO_RELATIVE_RE.findall(code))
        results["network_calls"] = int(results["network_calls"]) + len(NETWORK_CALL_RE.findall(code))
        results["service_worker_registration"] = int(results["service_worker_registration"]) + len(WORKER_RE.findall(code))
        if path.parent == front / "public" and SW_ASSET_RE.search(path.name):
            results["service_worker_asset"] = int(results["service_worker_asset"]) + 1
        has_nonlocal = False
        for found in URL_RE.finditer(code):
            kind = classify_url(found.group(0))
            key = {"loopback": "loopback_urls", "nonlocal": "nonlocal_urls",
                   "unknown": "unknown_urls", "credential": "credential_urls"}[kind]
            results[key] = int(results[key]) + 1
            has_nonlocal |= kind != "loopback"
        results["files_with_nonlocal_urls"] = int(results["files_with_nonlocal_urls"]) + int(has_nonlocal)
        if path.suffix.lower() in {".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs"}:
            joined_source.append(code)
    combined = "\n".join(joined_source)
    results["vite_keys_used"] = sum(key in combined for key in VITE_KEYS)

    for p in front.glob(".env*"):
        if p.is_file() and not p.is_symlink():
            results["env_files"] = int(results["env_files"]) + 1

    lockfile = front / "package-lock.json"
    if lockfile.is_file() and not lockfile.is_symlink():
        results["lockfile_present"] = True
        try:
            parsed = json.loads(safe_read(lockfile, LOCK_LIMIT))
        except ValueError:
            raise RuntimeError("Archived npm lockfile unreadable.") from None
        dependencies = parsed.get("packages", {}) if isinstance(parsed, dict) else {}
        if isinstance(dependencies, dict):
            results["lockfile_remote_packages"] = sum(
                isinstance(obj, dict) and isinstance(obj.get("resolved"), str)
                and obj["resolved"].startswith(("http://", "https://"))
                and classify_url(obj["resolved"]) != "loopback"
                for obj in dependencies.values()
            )
    return results


def main() -> int:
    print("=== 17 / FINANCE FRONTEND STATIC BUILD & NETWORK AUDIT — READ ONLY ===")
    if not (LAB / ".ILUMA_CITY_RESTORE_LAB").is_file():
        raise RuntimeError("Local verified restore marker absent.")
    values = audit(FRONT)
    labels = (
        ("source_files", "Frontend source/public/config files inspected"),
        ("loopback_urls", "Explicit localhost HTTP(S) or WebSocket URL references"),
        ("nonlocal_urls", "Explicit nonlocal HTTP(S)/WebSocket URLs (including comments/examples)"),
        ("unknown_urls", "Unparseable explicit URL references"),
        ("credential_urls", "URLs with embedded userinfo (not printed)"),
        ("files_with_nonlocal_urls", "Source files containing nonlocal/unknown URLs"),
        ("protocol_relative", "Protocol-relative host-looking references (heuristic)"),
        ("network_calls", "Potential fetch/axios/WebSocket/EventSource call sites"),
        ("service_worker_registration", "Potential service worker registrations"),
        ("service_worker_asset", "Potential public service-worker entry files"),
        ("vite_keys_used", "Vite environment key names referenced (of 4)"),
        ("npm_lifecycle_hooks", "npm lifecycle hooks defined (count)"),
        ("npm_build_shell_or_network", "npm build invokes shell/network/package-manager keyword"),
        ("lockfile_present", "npm package-lock.json present"),
        ("lockfile_remote_packages", "External npm lockfile resolved dependencies (NOT browser destinations)"),
        ("env_files", "Archived frontend .env* file count (values not printed)"),
    )
    for key, label in labels:
        v = values[key]
        print(label + ":", ("YES" if v else "NO") if isinstance(v, bool) else v)
    print("Static URL matches may be comments, documentation or benign dependencies.")
    print("This is NOT proof the frontend build or browser traffic will avoid production.")
    print("Do not build/serve archived frontend until an isolated localhost-only build plan is verified.")
    print("AUDIT 17 COMPLETE — no file, Docker, package, network or production changes.")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception:
        print("AUDIT 17 STOPPED — local archived metadata inspection failed.", file=sys.stderr)
        raise SystemExit(1)

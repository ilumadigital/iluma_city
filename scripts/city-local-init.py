#!/usr/bin/env python3
"""Create private, random local-only ILUMA CITY secrets. Never prints secrets.

This script deliberately NEVER contacts Hetzner, Google Drive or Finance,
never creates/changes databases, and never overwrites an existing .env.local.
"""
from __future__ import annotations

import os
from pathlib import Path
import secrets
import sys

ROOT = Path(__file__).resolve().parent.parent
ENV = ROOT / ".env.local"


def main() -> None:
    if ENV.exists() or ENV.is_symlink():
        print("CITY local .env.local already exists. No files changed.")
        return
    password = secrets.token_urlsafe(40)
    secret = secrets.token_urlsafe(48)
    content = (
        "# LOCAL DEVELOPMENT ONLY. This file contains CITY secrets. NEVER commit.\n"
        f"CITY_POSTGRES_PASSWORD={password}\n"
        f"CITY_DATABASE_URL=postgresql://city_user:{password}@127.0.0.1:55432/iluma_city\n"
        f"BETTER_AUTH_SECRET={secret}\n"
        "BETTER_AUTH_URL=http://127.0.0.1:3000\n"
    )
    previous_umask = os.umask(0o077)
    try:
        fd = os.open(ENV, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as stream:
            stream.write(content)
    finally:
        os.umask(previous_umask)
    print("Local CITY .env.local created (mode 0600); NO secret values printed.")
    print("Docker DB port: 127.0.0.1:55432; app: 127.0.0.1:3000.")
    print("This is a NEW CITY database, never Finance/Keycloak.")


if __name__ == "__main__":
    try:
        main()
    except OSError:
        print("Local CITY secret creation failed; no credentials displayed.", file=sys.stderr)
        raise SystemExit(1)

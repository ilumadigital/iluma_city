#!/usr/bin/env python3
"""16 — copy + verify one encrypted Finance backup to independent mounted storage.

GIANNIS-WS only. Copies ONLY .tar.gz.gpg and matching .sha256, NEVER the
decrypted restore-lab. Refuses destination on same filesystem and refuses
overwrites. Source and destination hashes are verified after copying.
No Docker, network, Hetzner or source files modified.
"""
from __future__ import annotations

import argparse
import hashlib
import os
from pathlib import Path
import re
import shutil
import sys
import tempfile


SOURCE = Path.home() / "iluma-finance-recovery"
OUTPUT_FOLDER = "iluma-finance-encrypted-recovery"


def digest(file: Path) -> str:
    sha = hashlib.sha256()
    with file.open("rb") as stream:
        for block in iter(lambda: stream.read(4 * 1024 * 1024), b""):
            sha.update(block)
    return sha.hexdigest()


def archive_and_checksum() -> tuple[Path, Path, str]:
    matches = sorted(SOURCE.glob("iluma-finance-recovery-*.tar.gz.gpg"))
    if len(matches) != 1:
        raise RuntimeError("Expected exactly one local encrypted Finance backup; STOP.")
    a = matches[0]
    if a.is_symlink() or not a.is_file() or a.stat().st_size < 1_000_000:
        raise RuntimeError("Source encrypted backup missing or unexpected.")
    manifest = a.with_name(a.name + ".sha256")
    if manifest.is_symlink() or not manifest.is_file() or manifest.stat().st_size > 4096:
        raise RuntimeError("Matching SHA-256 file missing or oversized.")
    entries = manifest.read_text(encoding="utf-8").splitlines()
    if len(entries) != 1:
        raise RuntimeError("Expected one SHA-256 entry; STOP.")
    match = re.fullmatch(r"([0-9a-fA-F]{64}) [ *](.+)", entries[0])
    if not match or match.group(2) not in (a.name, "./" + a.name):
        raise RuntimeError("Checksum file does not describe the source encrypted backup.")
    expected = match.group(1).lower()
    if digest(a) != expected:
        raise RuntimeError("SOURCE BACKUP SHA-256 MISMATCH; STOP.")
    return a, manifest, expected


def target_root(path: Path) -> Path:
    root = path.expanduser().resolve(strict=True)
    if not root.is_dir() or root.is_symlink():
        raise RuntimeError("Destination must already be an existing mounted directory.")
    if SOURCE.stat().st_dev == root.stat().st_dev:
        raise RuntimeError("Destination is on SAME filesystem as backup. Use external storage.")
    if not os.access(root, os.W_OK | os.X_OK):
        raise RuntimeError("External destination is not writable.")
    return root


def independent_device_notice() -> None:
    print("Different mounted FILESYSTEM: VERIFIED.")
    print("Different PHYSICAL DEVICE and safe off-site custody: operator must confirm.")
    print("Encryption passphrase must be stored separately from both copies.")


def main() -> int:
    cli = argparse.ArgumentParser(
        description="Encrypted Finance archive second-copy verification/copy, local-only"
    )
    modes = cli.add_mutually_exclusive_group(required=True)
    modes.add_argument("--check", action="store_true", help="Read-only eligibility check")
    modes.add_argument("--copy", action="store_true", help="Copy, then verify, encrypted files")
    cli.add_argument("--destination", required=True, type=Path,
                     help="Existing mounted external-device directory, e.g. /media/$USER/USB")
    args = cli.parse_args()

    if not (SOURCE / "restore-lab" / ".ILUMA_CITY_RESTORE_LAB").is_file():
        raise RuntimeError("Verified local restore-lab marker is missing.")
    source, manifest, expected = archive_and_checksum()
    root = target_root(args.destination)
    folder = root / OUTPUT_FOLDER
    if folder.is_symlink():
        raise RuntimeError("Refusing symlink for destination subfolder.")
    if folder.exists() and not folder.is_dir():
        raise RuntimeError("Destination subfolder is not a directory.")
    if folder.exists() and folder.stat().st_dev != root.stat().st_dev:
        raise RuntimeError("Destination subfolder crosses an unexpected filesystem.")

    print("=== FINANCE ENCRYPTED SECOND-COPY SAFETY CHECK ===")
    print("Local original .gpg and checksum: SHA-256 VERIFIED")
    print("Original encrypted archive size (MiB):",
          round(source.stat().st_size / (1024 * 1024), 1))
    independent_device_notice()

    if args.check:
        print("External target present:", "YES")
        print("Existing encrypted copy:", "YES" if (folder / source.name).is_file() else "NO")
        print("CHECK PASS — no files or Docker resources changed.")
        return 0

    if not folder.exists():
        folder.mkdir(mode=0o700)
    # Ignore chmod unsupported on FAT; mounting encrypted media is preferred.
    try:
        folder.chmod(0o700)
    except OSError:
        pass
    dest_archive = folder / source.name
    dest_manifest = folder / manifest.name
    for candidate in (dest_archive, dest_manifest):
        if candidate.exists() or candidate.is_symlink():
            raise RuntimeError(
                "A target file already exists. Refusing overwrite; verify manually."
            )
    space = shutil.disk_usage(folder).free
    if space < source.stat().st_size + 256 * 1024 * 1024:
        raise RuntimeError("Insufficient space on independent destination.")

    # O_EXCL ensures no existing file is silently replaced; partial copies
    # are deleted on errors. The source recovery archive is never modified.
    created: list[Path] = []
    try:
        for origin, target in ((source, dest_archive), (manifest, dest_manifest)):
            fd = os.open(target, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
            created.append(target)
            with os.fdopen(fd, "wb") as out, origin.open("rb") as inp:
                shutil.copyfileobj(inp, out, 4 * 1024 * 1024)
                out.flush()
                os.fsync(out.fileno())
            if origin.stat().st_size != target.stat().st_size:
                raise RuntimeError("Copied file size mismatch.")
        if digest(dest_archive) != expected:
            raise RuntimeError("Copied encrypted archive SHA-256 mismatch.")
        if digest(dest_manifest) != digest(manifest):
            raise RuntimeError("Copied checksum manifest SHA-256 mismatch.")
    except BaseException:
        for dest in created:
            dest.unlink(missing_ok=True)
        raise

    print("Original and SECOND encrypted backup SHA-256: MATCH")
    print("Original and SECOND checksum file: MATCH")
    print("SECOND ENCRYPTED BACKUP COPY PASS — separate filesystem verified.")
    print("For Script 15 --second-backup use file in external directory:")
    print(str(dest_archive))
    print("Keep encrypted backup storage separate; do not copy decrypted restore-lab.")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as exc:
        # Only trusted static errors; no raw archive or env contents.
        print("SECOND BACKUP STOPPED: " + str(exc), file=sys.stderr)
        sys.exit(1)

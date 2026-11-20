#!/usr/bin/env python3
"""Read-only diagnostics for the imported Finance/Keycloak Docker image archive.

Run on GIANNIS-WS only. Does not load images, run containers, modify Docker,
print secret env values, print archived Docker config or change production.
"""
from pathlib import Path
import json
import os
import re
import shutil
import subprocess
import sys
import tarfile

lab = Path.home() / "iluma-finance-recovery" / "restore-lab"
manifest_path = lab / "meta" / "running-images.tsv"
archive = lab / "images" / "finance-and-keycloak-images.tar"

def quiet(cmd, timeout=30):
    try:
        return subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                              timeout=timeout, check=False)
    except (OSError, subprocess.TimeoutExpired):
        return None

def main():
    print("=== READ-ONLY IMAGE IMPORT DIAGNOSTICS — GIANNIS-WS ===")
    if not (lab / ".ILUMA_CITY_RESTORE_LAB").is_file() or not manifest_path.is_file():
        raise RuntimeError("Missing local verified recovery lab.")
    if not archive.is_file():
        raise RuntimeError("Missing image archive.")
    if os.environ.get("DOCKER_HOST") and not os.environ["DOCKER_HOST"].startswith("unix://"):
        raise RuntimeError("Docker is configured for a remote host; aborting.")
    context = quiet(["docker", "context", "show"])
    if context is None or context.returncode:
        raise RuntimeError("Docker context unavailable.")
    ctx_name = context.stdout.decode(errors="replace").strip()
    endpoint = quiet(["docker", "context", "inspect", ctx_name,
                      "--format", "{{.Endpoints.docker.Host}}"])
    if endpoint is None or endpoint.returncode or not endpoint.stdout.startswith(b"unix://"):
        raise RuntimeError("Docker context is not a local Unix socket.")
    info = quiet(["docker", "info", "--format", "{{.DockerRootDir}}"])
    if info is None or info.returncode:
        raise RuntimeError("Local Docker daemon unavailable.")
    print("Docker target: LOCAL Unix socket (confirmed)")

    images = {}
    for line in manifest_path.read_text(encoding="utf-8").splitlines():
        cols = line.split("\t")
        if len(cols) != 3 or not re.fullmatch(r"sha256:[0-9a-f]{64}", cols[2]):
            raise RuntimeError("Invalid image inventory format.")
        images[cols[0]] = cols[2]
    if len(images) < 5:
        raise RuntimeError("Incomplete archived running image inventory.")
    print("Archived container entries:", len(images))
    unique_ids = set(images.values())
    print("Unique archived image IDs:", len(unique_ids))
    found = set()
    for iid in unique_ids:
        p = quiet(["docker", "image", "inspect", "--format", "{{.Id}}", iid])
        if p is not None and p.returncode == 0 and p.stdout.decode().strip() == iid:
            found.add(iid)
    print("Matching image IDs currently present locally:", str(len(found)) + "/" + str(len(unique_ids)))
    print("Image IDs still missing locally:", len(unique_ids - found))

    print("Archived Docker image tar size (MiB):", round(archive.stat().st_size / (1024 * 1024), 1))
    print("Checking archive tar headers without extracting or loading...")
    try:
        with tarfile.open(archive, mode="r:") as tar:
            paths = tar.getnames()
    except (OSError, tarfile.TarError):
        print("Docker archive TAR structure: INVALID or unreadable")
        return 2
    print("Docker archive TAR structure: readable")
    print("Archive index found:", "yes" if "manifest.json" in paths or "index.json" in paths else "no")
    print("Archive members:", len(paths))

    home_disk = shutil.disk_usage(str(archive.parent))
    print("Free disk for archive directory (GiB):", round(home_disk.free / (1024**3), 1))
    docker_root = info.stdout.decode(errors="replace").strip()
    try:
        dock_disk = shutil.disk_usage(docker_root)
        print("Free disk for Docker image store (GiB):", round(dock_disk.free / (1024**3), 1))
    except OSError:
        print("Free disk for Docker image store: unavailable without extra permissions")

    print("SUMMARY: diagnosis completed WITHOUT Docker changes.")
    print("If IDs are missing, the preceding load failed or did not import all images.")
    print("If all IDs are present, the earlier failure needs a separate step-level diagnosis.")
    print("Do not paste raw 'docker image load' output or archived files/secrets into chat.")
    return 0

if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as exc:
        print("READ-ONLY DIAGNOSTIC STOPPED:", str(exc), file=sys.stderr)
        sys.exit(1)

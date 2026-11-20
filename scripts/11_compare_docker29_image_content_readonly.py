#!/usr/bin/env python3
"""ILUMA CITY / 11 — read-only compare archived Docker image *contents* to
images visible in the local Docker store, regardless of image-ID differences.

Never prints image IDs, tags, image configs, layer IDs, env values or paths.
Never loads/tags/deletes images or creates Docker resources.
"""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tarfile

LAB = Path.home() / "iluma-finance-recovery" / "restore-lab"
IMAGE_TAR = LAB / "images" / "finance-and-keycloak-images.tar"
INV = LAB / "meta" / "running-images.tsv"


def call(argv: list[str], timeout: int = 45) -> subprocess.CompletedProcess:
    try:
        result = subprocess.run(
            argv, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            check=False, timeout=timeout)
    except (OSError, subprocess.TimeoutExpired):
        raise RuntimeError("A read-only local Docker query failed; details hidden.") from None
    if result.returncode != 0:
        raise RuntimeError("A read-only local Docker query failed; details hidden.")
    return result


def local_docker() -> None:
    if os.getenv("DOCKER_HOST") and not os.environ["DOCKER_HOST"].startswith("unix://"):
        raise RuntimeError("Refusing remote DOCKER_HOST.")
    context = call(["docker", "context", "show"]).stdout.decode().strip()
    endpoint = call([
        "docker", "context", "inspect", context,
        "--format", "{{.Endpoints.docker.Host}}"
    ]).stdout.decode().strip()
    if not endpoint.startswith("unix://"):
        raise RuntimeError("Refusing Docker context without local Unix socket.")
    call(["docker", "info"], timeout=30)
    print("Local Docker Unix socket: confirmed")


def old_image_fingerprints() -> tuple[dict[str, tuple], int, int]:
    expected = set()
    for line in INV.read_text(encoding="utf-8").splitlines():
        parts = line.split("\t")
        if len(parts) != 3 or not re.fullmatch(r"sha256:[a-f0-9]{64}", parts[2]):
            raise RuntimeError("Invalid archived image inventory.")
        expected.add(parts[2][7:])

    by_id: dict[str, tuple] = {}
    manifest_tags = 0
    manifest_without_tags = 0
    with tarfile.open(IMAGE_TAR, "r:") as t:
        members = {x.name.removeprefix("./"): x for x in t.getmembers()}
        item = members.get("manifest.json")
        if not item or not item.isfile() or item.size > 4_000_000:
            raise RuntimeError("Missing or invalid Docker manifest.")
        with t.extractfile(item) as fd:
            manifest = json.load(fd)
        if not isinstance(manifest, list):
            raise RuntimeError("Docker manifest is not a list.")
        for entry in manifest:
            if not isinstance(entry, dict) or not isinstance(entry.get("Config"), str):
                raise RuntimeError("Invalid Docker manifest image record.")
            cfgpath = entry["Config"].removeprefix("./")
            cfg = members.get(cfgpath)
            if cfg is None or not cfg.isfile() or cfg.size > 10_000_000:
                raise RuntimeError("Missing/oversized image config blob.")
            with t.extractfile(cfg) as fd:
                data = fd.read()
            digest = hashlib.sha256(data).hexdigest()
            if digest not in expected:
                raise RuntimeError("Archived image config differs from running-image inventory.")
            obj = json.loads(data)
            root = obj.get("rootfs") or {}
            layers = root.get("diff_ids") or []
            if not isinstance(layers, list) or not all(isinstance(x, str) for x in layers):
                raise RuntimeError("Invalid archived RootFS layer list.")
            by_id[digest] = (obj.get("os"), obj.get("architecture"), tuple(layers))
            tags = entry.get("RepoTags") or []
            if not isinstance(tags, list):
                raise RuntimeError("Malformed Docker RepoTags metadata.")
            manifest_tags += len(tags)
            manifest_without_tags += int(not tags)

    if set(by_id) != expected:
        raise RuntimeError("Docker manifest does not cover the complete running image set.")
    return by_id, manifest_tags, manifest_without_tags


def local_image_fingerprints() -> tuple[set[str], dict[str, tuple]]:
    ids = {
        line.strip() for line in
        call(["docker", "image", "ls", "--all", "--no-trunc",
              "--format", "{{.ID}}"], timeout=45).stdout.decode(errors="replace").splitlines()
        if line.strip()
    }
    result = {}
    for image_id in ids:
        # No tag names or image configuration are ever printed or stored in files.
        raw = call(["docker", "image", "inspect", image_id], timeout=30).stdout
        meta = json.loads(raw)
        if not meta or not isinstance(meta[0], dict):
            continue
        obj = meta[0]
        platform = (obj.get("Os"), obj.get("Architecture"))
        layers = (obj.get("RootFS") or {}).get("Layers") or []
        if not isinstance(layers, list):
            continue
        result[image_id] = (platform[0], platform[1], tuple(layers))
    return ids, result


def main() -> int:
    print("=== DOCKER 29 CONTENT VS IMAGE-ID CHECK (READ ONLY) ===")
    if not (LAB / ".ILUMA_CITY_RESTORE_LAB").is_file() or not INV.is_file() or not IMAGE_TAR.is_file():
        raise RuntimeError("Missing the verified local recovery lab or archive.")
    local_docker()
    version = call(["docker", "version", "--format", "{{.Server.Version}}"]).stdout.decode().strip()
    print("Local Docker Engine version:", version)
    driver_status = call(["docker", "info", "--format", "{{json .DriverStatus}}"]).stdout.decode(errors="replace")
    print("Containerd snapshotter reported:", "yes" if "io.containerd.snapshotter" in driver_status else "not confirmed")
    old, tag_count, no_tags = old_image_fingerprints()
    print("Original archived running images:", len(old))
    print("Archive manifest repository-tag entries:", tag_count)
    print("Archive image entries without tags:", no_tags)

    ids, local = local_image_fingerprints()
    print("Locally listed image IDs (including --all):", len(ids))
    matched = []
    for oldid, fingerprint in old.items():
        matching_ids = [iid for iid, fp in local.items() if fp == fingerprint]
        matched.append((oldid in ids, len(matching_ids)))

    exact_id = sum(exact for exact, _ in matched)
    same_content = sum(num > 0 for _, num in matched)
    changed_id = sum((not exact) and (num > 0) for exact, num in matched)
    missing = len(old) - same_content
    print("Original image IDs visible exactly:", str(exact_id) + "/" + str(len(old)))
    print("Images with matching Linux platform + ordered RootFS layers:",
          str(same_content) + "/" + str(len(old)))
    print("Images matching by RootFS despite changed IDs:", changed_id)
    print("Images NOT matched by either content fingerprint:", missing)
    if same_content == len(old) and changed_id:
        print("DIAGNOSIS: images may be loaded with new Docker 29 IDs; do not rely on original IDs.")
    elif no_tags == len(old) and missing:
        print("DIAGNOSIS: source image archive has NO repository tags and some images are not visible.")
        print("A separate, safely retagged image archive may be required for containerd.")
    elif missing:
        print("DIAGNOSIS: some restored images are not visible; additional import investigation required.")
    else:
        print("DIAGNOSIS: all original image contents are already visible in local Docker.")
    print("RESULT: READ-ONLY CHECK COMPLETE — no Docker resources modified.")
    return 0

if __name__ == "__main__":
    try:
        sys.exit(main())
    except (OSError, ValueError, tarfile.TarError, json.JSONDecodeError, RuntimeError) as exc:
        if isinstance(exc, RuntimeError):
            detail = str(exc)
        else:
            detail = type(exc).__name__
        print("READ-ONLY CONTENT CHECK STOPPED: " + detail, file=sys.stderr)
        sys.exit(1)

#!/usr/bin/env python3
"""Private Docker-save compatibility helper for ILUMA CITY recovery.

Converts an *untagged* docker-save TAR to a NEW temporary docker-save TAR with
unique local repository tags. Original archive is read-only, never replaced.
This module never starts Docker or reads production hosts/network.
"""
from __future__ import annotations

import copy
import hashlib
from io import BytesIO
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import tarfile


def _path(name: str) -> str:
    while name.startswith("./"):
        name = name[2:]
    if not name or name.startswith("/") or ".." in PurePosixPath(name).parts:
        raise ValueError("Archive has an unsafe TAR path.")
    return name


def _tar_info(name: str, size: int) -> tarfile.TarInfo:
    info = tarfile.TarInfo(name)
    info.size = size
    info.mode = 0o600
    info.uid = 0
    info.gid = 0
    info.mtime = 0
    return info


def make_local_tagged_archive(
    archive_file: Path,
    target_file: Path,
    running_ids: dict[str, str],
    tags: dict[str, str],
) -> dict[str, tuple[str, str, tuple[str, ...]]]:
    """Return expected (OS, architecture, RootFS diffIDs) for each service.

    Reject malformed/unmatched images before writing. Output gets 0600 perms;
    caller must keep it in a private temporary directory and delete on exit.
    """
    if set(running_ids) != set(tags) or len(running_ids) != 5:
        raise ValueError("Expected five exact service mappings.")
    expected_sha: dict[str, list[str]] = {}
    for service, original_id in running_ids.items():
        if not re.fullmatch(r"sha256:[0-9a-f]{64}", original_id):
            raise ValueError("Invalid original Docker image SHA-256.")
        if not re.fullmatch(r"[a-z0-9./_-]+:[a-z0-9._-]+", tags[service]):
            raise ValueError("Invalid local recovery image tag.")
        expected_sha.setdefault(original_id[7:], []).append(tags[service])
    if len(set(tags.values())) != 5:
        raise ValueError("Duplicate proposed Docker tags.")
    if target_file.exists() or target_file.is_symlink():
        raise FileExistsError("Tagged archive destination already exists.")
    if not archive_file.is_file():
        raise FileNotFoundError("Original image archive missing.")
    if shutil.disk_usage(target_file.parent).free < archive_file.stat().st_size * 2 + 1024**3:
        raise RuntimeError("Insufficient free space for temporary private tagged archive.")

    fingerprints: dict[str, tuple[str, str, tuple[str, ...]]] = {}
    with tarfile.open(archive_file, mode="r:") as src:
        members: dict[str, tarfile.TarInfo] = {}
        for member in src.getmembers():
            normalized = _path(member.name)
            if normalized in members:
                raise ValueError("Duplicate TAR member: refusing ambiguous image archive.")
            members[normalized] = member

        # Archives exported by Docker's containerd store may carry BOTH the OCI
        # layout (oci-layout + index.json) and a Docker-compatible manifest.json.
        # containerd imports the OCI index in preference to manifest.json; that
        # silently IGNORES any RepoTags we added to the Docker manifest. Produce
        # a pure Docker-save-compatible TEMPORARY copy by omitting only the OCI
        # layout markers. All configs and layers remain unmodified.
        has_oci_layout = "oci-layout" in members
        if has_oci_layout:
            marker = members["oci-layout"]
            if not marker.isfile() or marker.size > 4096 or "index.json" not in members:
                raise ValueError("Invalid dual-format Docker/OCI archive markers.")
            with src.extractfile(marker) as f:
                oci_meta = json.load(f)
            if oci_meta.get("imageLayoutVersion") != "1.0.0":
                raise ValueError("Unsupported OCI layout version.")

        entry = members.get("manifest.json")
        if not entry or not entry.isfile() or entry.size > 4_000_000:
            raise ValueError("Missing Docker save manifest.")
        with src.extractfile(entry) as f:
            original_manifest = json.load(f)
        if not isinstance(original_manifest, list) or len(original_manifest) != len(expected_sha):
            raise ValueError("Docker image manifest and original image count differ.")

        manifest = copy.deepcopy(original_manifest)
        repositories: dict[str, dict[str, str]] = {}
        assigned_configs: set[str] = set()
        for item in manifest:
            if not isinstance(item, dict):
                raise ValueError("Invalid manifest record.")
            config_path = _path(item.get("Config", ""))
            config_member = members.get(config_path)
            if config_member is None or not config_member.isfile() or config_member.size > 8_000_000:
                raise ValueError("Image config blob missing.")
            with src.extractfile(config_member) as f:
                raw = f.read()
            digest = hashlib.sha256(raw).hexdigest()
            if digest not in expected_sha or digest in assigned_configs:
                raise ValueError("Image config digest not in the original inventory.")
            assigned_configs.add(digest)
            meta = json.loads(raw)
            rootfs = (meta.get("rootfs") or {}).get("diff_ids")
            if not isinstance(rootfs, list) or not all(
                isinstance(d, str) and re.fullmatch(r"sha256:[0-9a-f]{64}", d)
                for d in rootfs
            ):
                raise ValueError("Image has invalid RootFS digest list.")
            if meta.get("os") != "linux" or meta.get("architecture") != "amd64":
                raise ValueError("Archived image platform is not Linux/AMD64.")
            paths = item.get("Layers")
            if not isinstance(paths, list) or not paths or not all(isinstance(p, str) for p in paths):
                raise ValueError("Image layer path list missing.")
            layer_paths = [_path(p) for p in paths]
            if any(p not in members or not members[p].isfile() for p in layer_paths):
                raise ValueError("Image archive is missing a referenced layer.")
            original_tags = item.get("RepoTags") or []
            if original_tags:
                raise ValueError("Archive already has repository tags; no modification appropriate.")

            current_tags = expected_sha[digest]
            item["RepoTags"] = current_tags
            # Docker-save legacy repositories file uses the last layer directory.
            final_layer = str(PurePosixPath(layer_paths[-1]).parent)
            for tag in current_tags:
                repository, tag_name = tag.rsplit(":", 1)
                repositories.setdefault(repository, {})[tag_name] = final_layer
            for service, original_id in running_ids.items():
                if original_id[7:] == digest:
                    fingerprints[service] = ("linux", "amd64", tuple(rootfs))

        if assigned_configs != set(expected_sha):
            raise ValueError("Docker manifest omits one or more required image configs.")
        if "repositories" in members:
            raise ValueError("Existing repositories file must not be overwritten.")

        modified_manifest = json.dumps(manifest, separators=(",", ":")).encode()
        # OCI archives use blob paths rather than legacy layer IDs. A
        # 'repositories' file mapped to blob directory names would be invalid.
        # In that case, Docker's containerd importer uses RepoTags from
        # manifest.json after the OCI markers are removed.
        repo_json = (json.dumps(repositories, separators=(",", ":")).encode()
                     if not has_oci_layout else None)

        # Never mutate/rewrite source archive; stream each TAR entry into a fresh,
        # private and short-lived tarball to make it loadable on containerd.
        fd = os.open(target_file, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        try:
            with os.fdopen(fd, "wb") as output, tarfile.open(fileobj=output, mode="w|") as dest:
                for member in src.getmembers():
                    member_name = _path(member.name)
                    if has_oci_layout and member_name in ("oci-layout", "index.json"):
                        # Ensure the imported archive is treated as Docker-save
                        # and resolves the new manifest RepoTags (not OCI refs).
                        continue
                    if member_name == "manifest.json":
                        info = _tar_info("manifest.json", len(modified_manifest))
                        dest.addfile(info, BytesIO(modified_manifest))
                    elif member.isfile():
                        dest.addfile(member, src.extractfile(member))
                    else:
                        dest.addfile(member)
                if repo_json is not None:
                    dest.addfile(_tar_info("repositories", len(repo_json)), BytesIO(repo_json))
        except BaseException:
            target_file.unlink(missing_ok=True)
            raise
    return fingerprints

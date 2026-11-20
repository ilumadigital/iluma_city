#!/usr/bin/env python3
"""No-Docker unit tests for private re-tagging of an untagged docker-save TAR."""
from __future__ import annotations

import hashlib
from io import BytesIO
import json
from pathlib import Path
import tempfile
import tarfile
import unittest

from recovery_image_tags import make_local_tagged_archive


def add(t: tarfile.TarFile, name: str, data: bytes) -> None:
    entry = tarfile.TarInfo(name)
    entry.size = len(data)
    t.addfile(entry, BytesIO(data))


class RecoveryImageTagsTest(unittest.TestCase):
    def test_retag_original_intact_and_five_services(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            original = root / "original.tar"
            copy = root / "private-tagged.tar"
            ids = {}
            manifests = []
            configs = []
            # Four unique images, five services (Postgres image shared).
            for i, service in enumerate((
                "finance-postgres", "keycloak", "finance-backend", "finance-frontend"
            )):
                cfg = {
                    "os": "linux",
                    "architecture": "amd64",
                    "rootfs": {
                        "type": "layers",
                        "diff_ids": ["sha256:" + format(i + 1, "064x")],
                    },
                }
                raw = json.dumps(cfg, sort_keys=True).encode()
                digest = hashlib.sha256(raw).hexdigest()
                ids[service] = "sha256:" + digest
                layer = f"unique-layer-{i}/layer.tar"
                manifests.append({
                    "Config": digest + ".json",
                    "RepoTags": None,
                    "Layers": [layer],
                })
                configs.append((digest + ".json", raw, layer))
            ids["keycloak-postgres"] = ids["finance-postgres"]
            tags = {
                name: f"localhost/iluma-city-recovery-test/{name}:snapshot"
                for name in ids
            }
            with tarfile.open(original, "w") as t:
                add(t, "manifest.json", json.dumps(manifests).encode())
                for name, raw, layer in configs:
                    add(t, name, raw)
                    add(t, layer, b"mock-layer")
            before = hashlib.sha256(original.read_bytes()).hexdigest()
            result = make_local_tagged_archive(original, copy, ids, tags)
            after = hashlib.sha256(original.read_bytes()).hexdigest()
            self.assertEqual(before, after)
            self.assertEqual(len(result), 5)
            self.assertEqual(copy.stat().st_mode & 0o777, 0o600)

            with tarfile.open(copy, "r:") as t:
                manifest = json.load(t.extractfile("manifest.json"))
                repositories = json.load(t.extractfile("repositories"))
                self.assertEqual(len(manifest), 4)
                all_tags = [tag for m in manifest for tag in m["RepoTags"]]
                self.assertEqual(set(all_tags), set(tags.values()))
                self.assertEqual(len(all_tags), 5)
                self.assertIn(
                    "keycloak-postgres",
                    "/".join(all_tags),
                )
                self.assertEqual(sum(len(tags) for tags in repositories.values()), 5)
                for name, raw, layer in configs:
                    self.assertEqual(t.extractfile(name).read(), raw)
                    self.assertEqual(t.extractfile(layer).read(), b"mock-layer")

    def test_dual_format_oci_archive_forces_docker_manifest_tag_import(self):
        """OCI layout must not override freshly added Docker RepoTags."""
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            original = root / "dual-oci-docker.tar"
            output = root / "tagged-pure-docker.tar"
            ids = {}
            manifest = []
            configs = []
            for i, name in enumerate((
                "finance-postgres", "keycloak", "finance-backend", "finance-frontend"
            )):
                obj = {
                    "os": "linux", "architecture": "amd64",
                    "rootfs": {
                        "type": "layers",
                        "diff_ids": ["sha256:" + format(i + 1, "064x")],
                    },
                }
                blob = json.dumps(obj, sort_keys=True).encode()
                digest = hashlib.sha256(blob).hexdigest()
                ids[name] = "sha256:" + digest
                cfgpath = "blobs/sha256/" + digest
                layerpath = "blobs/sha256/" + format(100 + i, "064x")
                configs.append((cfgpath, blob, layerpath))
                manifest.append({"Config": cfgpath, "RepoTags": None, "Layers": [layerpath]})
            ids["keycloak-postgres"] = ids["finance-postgres"]
            tags = {
                name: f"localhost/iluma-city-recovery-unit/{name}:snapshot"
                for name in ids
            }
            with tarfile.open(original, "w") as tar:
                add(tar, "oci-layout", b'{"imageLayoutVersion":"1.0.0"}')
                add(tar, "index.json", b'{"schemaVersion":2,"manifests":[]}')
                add(tar, "manifest.json", json.dumps(manifest).encode())
                for name, blob, layerpath in configs:
                    add(tar, name, blob)
                    add(tar, layerpath, b"private-image-layer-fixture")
            original_sha = hashlib.sha256(original.read_bytes()).hexdigest()
            fingerprints = make_local_tagged_archive(original, output, ids, tags)
            self.assertEqual(original_sha, hashlib.sha256(original.read_bytes()).hexdigest())
            self.assertEqual(len(fingerprints), 5)
            self.assertEqual(output.stat().st_mode & 0o777, 0o600)
            with tarfile.open(output, "r:") as tar:
                members = set(tar.getnames())
                self.assertNotIn("oci-layout", members)
                self.assertNotIn("index.json", members)
                self.assertNotIn("repositories", members)
                self.assertIn("manifest.json", members)
                content = json.load(tar.extractfile("manifest.json"))
                self.assertEqual(len(content), 4)
                actual_tags = [tag for item in content for tag in item["RepoTags"]]
                self.assertEqual(len(actual_tags), 5)
                self.assertEqual(set(actual_tags), set(tags.values()))
                for cfgname, cfgblob, layer in configs:
                    self.assertEqual(tar.extractfile(cfgname).read(), cfgblob)
                    self.assertEqual(
                        tar.extractfile(layer).read(), b"private-image-layer-fixture"
                    )

    def test_rejects_untrusted_tag_collisions_and_original_file_overwrite(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            original = root / "original.tar"
            original.write_bytes(b"dummy")
            with self.assertRaises(FileExistsError):
                make_local_tagged_archive(
                    original, original,
                    {f"service{i}": "sha256:" + "a" * 64 for i in range(5)},
                    {f"service{i}": f"test/service{i}:snapshot" for i in range(5)},
                )

if __name__ == "__main__":
    unittest.main()

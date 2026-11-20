#!/usr/bin/env python3
"""Offline tests of Finance encrypted archive second-copy validation."""
from __future__ import annotations
import hashlib
import importlib.util
from pathlib import Path
import sys
import tempfile
import unittest

SCRIPTS=Path(__file__).resolve().parent
spec=importlib.util.spec_from_file_location(
    "encrypted_copy_16", SCRIPTS/"16_create_verify_independent_encrypted_copy.py"
)
mod=importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)

class EncryptedBackupSecondCopy(unittest.TestCase):
    def test_source_sha256_and_reject_tampering(self):
        with tempfile.TemporaryDirectory() as name:
            original=mod.SOURCE
            try:
                mod.SOURCE=Path(name)
                archive=mod.SOURCE/"iluma-finance-recovery-20261118T152835Z.tar.gz.gpg"
                archive.write_bytes(b"gpg-encrypted-test-fixture"*50000)
                manifest=mod.SOURCE/(archive.name+".sha256")
                digest=hashlib.sha256(archive.read_bytes()).hexdigest()
                manifest.write_text(f"{digest}  {archive.name}\n")
                a,m,d=mod.archive_and_checksum()
                self.assertEqual((a,m,d),(archive,manifest,digest))
                archive.write_bytes(b"not-the-original-file")
                with self.assertRaises(RuntimeError):
                    mod.archive_and_checksum()
            finally:
                mod.SOURCE=original

    def test_malformed_manifest_and_missing_archive(self):
        with tempfile.TemporaryDirectory() as name:
            original=mod.SOURCE
            try:
                mod.SOURCE=Path(name)
                with self.assertRaises(RuntimeError):
                    mod.archive_and_checksum()
                archive=mod.SOURCE/"iluma-finance-recovery-20261118T152835Z.tar.gz.gpg"
                archive.write_bytes(b"test data"*300000)
                bad=mod.SOURCE/(archive.name+".sha256")
                bad.write_text("malformed\n")
                with self.assertRaises(RuntimeError):
                    mod.archive_and_checksum()
            finally:
                mod.SOURCE=original

if __name__=="__main__":
    unittest.main()

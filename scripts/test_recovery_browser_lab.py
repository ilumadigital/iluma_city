#!/usr/bin/env python3
"""No-Docker guardrail tests for the ephemeral Keycloak browser-auth lab."""
from __future__ import annotations
import importlib.util
import hashlib
import tempfile
from pathlib import Path
import sys
import unittest

SCRIPTS = Path(__file__).resolve().parent
sys.path.insert(0, str(SCRIPTS))
spec = importlib.util.spec_from_file_location(
    'local_keycloak_browser_15', SCRIPTS / '15_local_keycloak_browser_pkce_lab.py'
)
lab = importlib.util.module_from_spec(spec)
spec.loader.exec_module(lab)


class TestBrowserSafety(unittest.TestCase):
    def test_exact_loopback_urls_and_policy(self):
        self.assertEqual(lab.PUBLIC_PAGE, 'http://127.0.0.1:18780')
        self.assertEqual(lab.PUBLIC_KC, 'http://127.0.0.1:18781')
        self.assertEqual(lab.CALLBACK, 'http://127.0.0.1:18780/callback')
        sql = lab.client_policy_sql('test-realm', 'test-client')
        self.assertIn('DELETE FROM public.redirect_uris', sql)
        self.assertIn('DELETE FROM public.web_origins', sql)
        self.assertIn("'http://127.0.0.1:18780/callback'", sql)
        self.assertIn("'http://127.0.0.1:18780'", sql)
        self.assertIn('AND c.enabled=true AND c.public_client=true', sql)
        self.assertIn('COMMIT;', sql)
        self.assertIn('management_url=NULL', sql)
        self.assertNotIn('admin_url=NULL', sql)
        self.assertIn("column_name IN ('root_url','base_url','management_url')", sql)
        self.assertIn("column_name='ssl_required'", sql)
        self.assertNotIn('http://localhost', sql)

    def test_sql_quoted_and_rejects_nulls(self):
        sql = lab.client_policy_sql("we'ird", "cl'ient")
        self.assertIn("'we''ird'", sql)
        self.assertIn("'cl''ient'", sql)
        with self.assertRaises(RuntimeError):
            lab.sql_literal('abc\\x00def'.replace('\\x00', chr(0)))
        with self.assertRaises(RuntimeError):
            lab.sql_literal('')

    def test_no_host_redirect_follows(self):
        redir = lab.NoRedirect()
        self.assertIsNone(
            redir.redirect_request(None, None, 302, 'redirect', {},
                                   'http://www.example.com')
        )


    def test_google_drive_encrypted_archive_download_validation(self):
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            root = base / 'original'
            root.mkdir()
            lab_path = root / 'restore-lab'
            lab_path.mkdir()
            name = 'iluma-finance-recovery-20261118T152835Z.tar.gz.gpg'
            original = root / name
            original.write_bytes(b'fictional encrypted backup fixture' * 400)
            digest = hashlib.sha256(original.read_bytes()).hexdigest()
            manifest = root / (name + '.sha256')
            manifest.write_text(digest + '  ' + name + '\n')
            downloaded = base / 'downloaded'
            downloaded.mkdir()
            (downloaded / name).write_bytes(original.read_bytes())
            (downloaded / (name + '.sha256')).write_bytes(manifest.read_bytes())
            with self.assertRaises(RuntimeError):
                lab.verify_drive_download(downloaded, lab_path, False)
            lab.verify_drive_download(downloaded, lab_path, True)
            (downloaded / name).write_bytes(b'tampered downloaded encrypted file')
            with self.assertRaises(RuntimeError):
                lab.verify_drive_download(downloaded, lab_path, True)

    def test_drive_refuses_same_file_or_unmatched_manifest(self):
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            root = base / 'src'
            root.mkdir()
            lab_path = root / 'restore-lab'
            lab_path.mkdir()
            name = 'iluma-finance-recovery-20261118T152835Z.tar.gz.gpg'
            original = root / name
            original.write_bytes(b'example encrypted ciphertext')
            digest = hashlib.sha256(original.read_bytes()).hexdigest()
            (root / (name + '.sha256')).write_text(
                digest + '  ' + name + '\n'
            )
            with self.assertRaises(RuntimeError):
                lab.verify_drive_download(root, lab_path, True)
            downloaded = base / 'downloaded'
            downloaded.mkdir()
            (downloaded / name).symlink_to(original)
            (downloaded / (name + '.sha256')).write_bytes(
                (root / (name + '.sha256')).read_bytes()
            )
            with self.assertRaises(RuntimeError):
                lab.verify_drive_download(downloaded, lab_path, True)


if __name__ == '__main__':
    unittest.main()

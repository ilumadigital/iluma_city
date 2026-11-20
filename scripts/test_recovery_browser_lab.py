#!/usr/bin/env python3
"""No-Docker guardrail tests for the ephemeral Keycloak browser-auth lab."""
from __future__ import annotations
import importlib.util
import hashlib
import inspect
import json
import subprocess
from unittest.mock import patch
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


    def test_keycloak_must_be_on_exclusive_internal_docker_bridge(self):
        name = 'iluma-city-test-bridge'
        container = 'iluma-city-test-keycloak'
        network = {'Internal': True}
        ctr = {'NetworkSettings': {'Networks': {name: {'IPAddress':'172.21.0.8'}}},
               'HostConfig': {'PortBindings': None}}
        def fake_run(command, **kwargs):
            payload = [network] if command[1:3] == ['network','inspect'] else [ctr]
            return subprocess.CompletedProcess(command,0,json.dumps(payload).encode(),b'')
        with patch.object(lab, 'run', side_effect=fake_run):
            self.assertEqual(lab.inspect_private_keycloak_ip(container,name),'172.21.0.8')
            network['Internal']=False
            with self.assertRaises(RuntimeError):
                lab.inspect_private_keycloak_ip(container,name)
            network['Internal']=True
            ctr['HostConfig']['PortBindings']={'8080/tcp': [{'HostIp':'127.0.0.1','HostPort':'18781'}]}
            with self.assertRaises(RuntimeError):
                lab.inspect_private_keycloak_ip(container,name)
            ctr['HostConfig']['PortBindings']=None
            ctr['NetworkSettings']['Networks'][name]['IPAddress']='8.8.8.8'
            with self.assertRaises(RuntimeError):
                lab.inspect_private_keycloak_ip(container,name)
            ctr['NetworkSettings']['Networks'][name]['IPAddress']='172.21.0.8'
            ctr['NetworkSettings']['Networks']['unexpected']={'IPAddress':'172.22.0.2'}
            with self.assertRaises(RuntimeError):
                lab.inspect_private_keycloak_ip(container,name)

    def test_keycloak_proxy_loopback_only_and_no_docker_publish(self):
        source=inspect.getsource(lab.main)
        self.assertNotIn("'--publish'", source)
        self.assertNotIn('"--publish"', source)
        self.assertIn("inspect_private_keycloak_ip(kc,net)",source)
        self.assertIn("with LocalKeycloakForwarder(ip) as forwarder:",source)
        with self.assertRaises(RuntimeError):
            lab.LocalKeycloakForwarder('8.8.8.8')
        self.assertEqual(lab.PORT_KC,18781)
        self.assertEqual(lab.PUBLIC_KC,'http://127.0.0.1:18781')


if __name__ == '__main__':
    unittest.main()

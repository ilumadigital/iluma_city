#!/usr/bin/env python3
"""No-network unit tests for the read-only Finance frontend exposure audit."""
from __future__ import annotations

from contextlib import redirect_stdout
import importlib.util
from io import StringIO
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
SPEC = importlib.util.spec_from_file_location(
    "finance_readonly_audit_17", HERE / "17_frontend_production_url_audit_readonly.py"
)
audit_module = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(audit_module)


class TestFrontendRestoreBuildAudit(unittest.TestCase):
    def fixture(self,root:Path) -> Path:
        front = root / "opt" / "iluma-finance" / "frontend"
        (front / "src").mkdir(parents=True)
        (front / "public").mkdir()
        (front / "package.json").write_text(
            '{"scripts":{"build":"vite build","prebuild":"node check.js"}}'
        )
        (front / "package-lock.json").write_text(
            '{"packages":{"node_modules/example":'
            '{"resolved":"https://registry.npmjs.org/example.tgz"}}}'
        )
        (front / "src" / "index.js").write_text(
            "const remote='https://example.invalid/path';\n"
            "const local='http://127.0.0.1:18781/realms/test';\n"
            "navigator.serviceWorker.register('/sw.js'); fetch(remote);\n"
            "const backend=import.meta.env.VITE_API_BASE_URL;\n"
            "const auth=import.meta.env.VITE_KEYCLOAK_URL;\n"
        )
        (front / "public" / "sw.js").write_text("self.addEventListener('fetch',()=>{});")
        return front

    def test_url_risks_and_service_worker_detected_without_network(self):
        with tempfile.TemporaryDirectory() as tmp:
            front = self.fixture(Path(tmp))
            data = audit_module.audit(front)
            self.assertEqual(data["nonlocal_urls"],1)
            self.assertEqual(data["loopback_urls"],1)
            self.assertEqual(data["files_with_nonlocal_urls"],1)
            self.assertEqual(data["service_worker_registration"],1)
            self.assertEqual(data["service_worker_asset"],1)
            self.assertEqual(data["npm_lifecycle_hooks"],1)
            self.assertEqual(data["lockfile_remote_packages"],1)
            self.assertEqual(data["vite_keys_used"],2)
            self.assertFalse(data["npm_build_shell_or_network"])

    def test_symlink_never_followed_into_external_secret(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            front=self.fixture(root)
            external=root / "secrets.txt"
            external.write_text("https://secret.example.invalid/path")
            (front / "src" / "secrets.js").symlink_to(external)
            self.assertEqual(audit_module.audit(front)["nonlocal_urls"],1)

    def test_only_redacted_metrics_printed(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            front=self.fixture(root)
            (root / ".ILUMA_CITY_RESTORE_LAB").write_text("fixture")
            capture=StringIO()
            with patch.object(audit_module,"LAB",root), patch.object(audit_module,"FRONT",front):
                with redirect_stdout(capture):
                    self.assertEqual(audit_module.main(),0)
            output=capture.getvalue()
            self.assertIn("AUDIT 17 COMPLETE",output)
            self.assertNotIn("example.invalid",output)
            self.assertNotIn("registry.npmjs.org",output)
            self.assertNotIn("check.js",output)

    def test_classifies_only_loopback_as_local(self):
        self.assertEqual(audit_module.classify_url("http://localhost:18780/"),"loopback")
        self.assertEqual(audit_module.classify_url("http://127.0.0.1:18781/"),"loopback")
        self.assertEqual(audit_module.classify_url("https://example.invalid"),"nonlocal")
        self.assertEqual(audit_module.classify_url("http://user:pw@example.invalid/"),"credential")
        self.assertEqual(audit_module.classify_url("https:///broken"),"unknown")


if __name__ == "__main__":
    unittest.main()

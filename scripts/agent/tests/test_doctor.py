"""Tests for pre-flight agent:doctor port resolution and health summary."""
from __future__ import annotations

import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import doctor  # noqa: E402


class DoctorTests(unittest.TestCase):
    def test_resolve_ports_reads_swarm_worktree_metadata(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            meta = root / ".task/swarm-worktree.json"
            meta.parent.mkdir(parents=True)
            meta.write_text(json.dumps({"name": "slice-a", "pwa_port": 3123, "api_port": 9123}), encoding="utf-8")
            with patch.dict("os.environ", {}, clear=True):
                pwa_port, api_port, source = doctor.resolve_ports(root)
            self.assertEqual((pwa_port, api_port, source), (3123, 9123, "slice-a"))

    def test_run_doctor_reports_closed_ports_and_kiota_status(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            with (
                patch.object(doctor, "port_listening", return_value=False),
                patch.object(doctor, "check_kiota_parity", return_value="passed"),
            ):
                report = doctor.run_doctor(root)
            self.assertEqual(report["kiota_parity"], "passed")
            self.assertFalse(report["pwa"]["listening"])
            self.assertIsNone(report["pwa"]["health_status"])


if __name__ == "__main__":
    unittest.main()

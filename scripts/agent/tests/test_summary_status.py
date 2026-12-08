"""Exercise the real Task targets in a disposable directory with sentinel context."""
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[3]
if str(ROOT / "scripts/agent") not in sys.path:
    sys.path.insert(0, str(ROOT / "scripts/agent"))
from taskfile_loader import load_taskfile_tasks


class SummaryStatusTests(unittest.TestCase):
    def test_summary_does_not_read_skill_bodies(self):
        result = self.run_target("agent:summary")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertNotIn("WHOLE_REGISTRY_SENTINEL", result.stdout + result.stderr)
        self.assertIn("AGENT.md", result.stdout)
        self.assertNotIn("agent:status", result.stdout + result.stderr)
        self.assertNotIn("HANDOVER", result.stdout + result.stderr)

    def test_agent_status_target_is_removed(self):
        self.assertNotIn("agent:status", load_taskfile_tasks(ROOT))

    def run_target(self, target):
        tasks = load_taskfile_tasks(ROOT)
        with tempfile.TemporaryDirectory() as directory:
            fixture = Path(directory)
            (fixture / ".agents/skills").mkdir(parents=True)
            (fixture / ".agents/skills/README.md").write_text("WHOLE_REGISTRY_SENTINEL\n")
            (fixture / "Taskfile.yml").write_text(yaml.safe_dump({
                "version": "3", "tasks": {target: tasks[target]},
            }))
            return subprocess.run([shutil.which("task") or "task", "--silent", target],
                                  cwd=fixture, capture_output=True, text=True, timeout=15)


if __name__ == "__main__":
    unittest.main()

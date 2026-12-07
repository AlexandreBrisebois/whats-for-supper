import subprocess
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
if str(ROOT / "scripts/agent") not in sys.path:
    sys.path.insert(0, str(ROOT / "scripts/agent"))
from taskfile_loader import load_taskfile_data


class TaskfileContractGateTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.root = ROOT
        cls.taskfile = load_taskfile_data(cls.root)

    def test_review_contracts_reconciles_spec_mock_and_api_routes(self):
        commands = self.taskfile["tasks"]["review:contracts"]["cmds"]

        self.assertIn({"task": "agent:reconcile"}, commands)

    def test_operational_taskfiles_exist_and_task_list_exposes_all_domains(self):
        taskfiles_dir = self.root / "scripts" / "agent" / "taskfiles"
        for name in ("dev.yml", "docker.yml", "db.yml", "ops.yml"):
            self.assertTrue((taskfiles_dir / name).is_file(), f"Missing {name}")

        listed = subprocess.check_output(
            ["task", "-l"], cwd=self.root, text=True
        )
        for task_name in (
            "up",
            "dev:api",
            "down",
            "logs",
            "migrate",
            "seed",
            "health",
            "auth:token",
            "verify",
            "check:push",
        ):
            self.assertIn(f"* {task_name}:", listed)


if __name__ == "__main__":
    unittest.main()

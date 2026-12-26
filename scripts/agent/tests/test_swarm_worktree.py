"""Tests for isolated swarm worktree provisioning, port derivation, and cleanup."""
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from git_fixture import IsolatedGitTestCase  # noqa: E402
import swarm_worktree  # noqa: E402


class SwarmWorktreeTests(IsolatedGitTestCase):
    def setUp(self):
        super().setUp()
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        for cmd in (
            ["init", "-q"],
            ["config", "user.email", "swarm@example.com"],
            ["config", "user.name", "Swarm"],
        ):
            subprocess.run(["git", *cmd], cwd=self.root, check=True)
        (self.root / ".gitignore").write_text(".task/\n", encoding="utf-8")
        (self.root / "README.md").write_text("base\n", encoding="utf-8")
        subprocess.run(["git", "add", "."], cwd=self.root, check=True)
        subprocess.run(["git", "commit", "-qm", "init"], cwd=self.root, check=True)

    def tearDown(self):
        subprocess.run(["git", "worktree", "prune"], cwd=self.root, check=False)
        self._tmp.cleanup()
        super().tearDown()

    def test_create_list_env_and_safe_remove_lifecycle(self):
        meta_a = swarm_worktree.create_worktree(self.root, "team-api")
        meta_b = swarm_worktree.create_worktree(self.root, "team-pwa")

        wt_a = Path(meta_a["path"])
        self.assertTrue(wt_a.is_dir())
        self.assertEqual(meta_a["branch"], "swarm/team-api")
        self.assertFalse((wt_a / ".task/handover.md").exists())
        self.assertNotIn("handover_path", meta_a)
        self.assertGreaterEqual(meta_a["pwa_port"], 3100)
        self.assertLess(meta_a["pwa_port"], 3500)
        self.assertNotEqual(meta_a["pwa_port"], meta_b["pwa_port"])

        # Parent git status remains completely clean because .task/ is gitignored
        parent_status = subprocess.check_output(
            ["git", "status", "--porcelain"], cwd=self.root, text=True
        ).strip()
        self.assertEqual(parent_status, "")

        # Env exports resolve both by slug from root and from inside the worktree
        env_from_root = swarm_worktree.read_worktree_env(self.root, "team-api")
        env_inside = swarm_worktree.read_worktree_env(wt_a)
        self.assertEqual(env_from_root, env_inside)
        self.assertEqual(env_inside["WFS_ISOLATED_RUNNER"], "1")
        self.assertEqual(env_inside["WFS_PWA_PORT"], str(meta_a["pwa_port"]))
        self.assertNotIn("WFS_HANDOVER_PATH", env_inside)

        listed = swarm_worktree.list_worktrees(self.root)
        by_name = {item["name"]: item for item in listed}
        self.assertIn("team-api", by_name)
        self.assertIn("team-pwa", by_name)

        # Dirty worktree blocks removal without --force
        (wt_a / "untracked.txt").write_text("work in progress\n", encoding="utf-8")
        with self.assertRaises(RuntimeError):
            swarm_worktree.remove_worktree(self.root, "team-api", force=False)

        swarm_worktree.remove_worktree(self.root, "team-api", force=True)
        self.assertFalse(wt_a.exists())
        swarm_worktree.remove_worktree(self.root, "team-pwa", force=False)

    def test_audit_worktrees_classifies_wip_scratch_and_merged(self):
        meta_wip = swarm_worktree.create_worktree(self.root, "audit-wip")
        swarm_worktree.create_worktree(self.root, "audit-clean")
        wt_wip = Path(meta_wip["path"])
        (wt_wip / "README.md").write_text("modified tracked\n", encoding="utf-8")
        (wt_wip / "scratch.txt").write_text("untracked\n", encoding="utf-8")

        rows = {row["name"]: row for row in swarm_worktree.audit_worktrees(self.root)}
        self.assertEqual(rows["audit-wip"]["dirty"], "wip:1")
        self.assertEqual(rows["audit-wip"]["bucket"], "hold-wip")
        self.assertEqual(rows["audit-clean"]["dirty"], "clean")
        self.assertTrue(rows["audit-clean"]["merged"])
        self.assertEqual(rows["audit-clean"]["bucket"], "safe")

        swarm_worktree.remove_worktree(self.root, "audit-wip", force=True)
        swarm_worktree.remove_worktree(self.root, "audit-clean", force=False)

    def test_rejects_unsafe_worktree_slugs(self):
        for bad in ("", "../escape", "UpperCase", "with space", "a" * 45):
            with self.subTest(bad=bad):
                with self.assertRaises(ValueError):
                    swarm_worktree.validate_slug(bad)

    def test_prune_worktrees_removes_safe_merged_and_keeps_wip_and_unmerged(self):
        meta_safe = swarm_worktree.create_worktree(self.root, "prune-safe")
        meta_wip = swarm_worktree.create_worktree(self.root, "prune-wip")
        meta_unmerged = swarm_worktree.create_worktree(self.root, "prune-unmerged")

        wt_wip = Path(meta_wip["path"])
        (wt_wip / "README.md").write_text("wip edit\n", encoding="utf-8")

        wt_unmerged = Path(meta_unmerged["path"])
        (wt_unmerged / "feature.txt").write_text("ahead\n", encoding="utf-8")
        subprocess.run(["git", "add", "feature.txt"], cwd=wt_unmerged, check=True)
        subprocess.run(["git", "commit", "-qm", "ahead"], cwd=wt_unmerged, check=True)

        dry = swarm_worktree.prune_worktrees(self.root, dry_run=True)
        self.assertEqual([item["name"] for item in dry["would_remove"]], ["prune-safe"])
        self.assertEqual(sorted(item["name"] for item in dry["kept"]), ["prune-unmerged", "prune-wip"])
        self.assertTrue(Path(meta_safe["path"]).is_dir())

        applied = swarm_worktree.prune_worktrees(self.root, dry_run=False)
        self.assertEqual([item["name"] for item in applied["removed"]], ["prune-safe"])
        self.assertEqual(sorted(item["name"] for item in applied["kept"]), ["prune-unmerged", "prune-wip"])
        self.assertFalse(Path(meta_safe["path"]).exists())
        branch_check = subprocess.run(
            ["git", "show-ref", "--verify", "--quiet", "refs/heads/swarm/prune-safe"],
            cwd=self.root,
            check=False,
        )
        self.assertNotEqual(branch_check.returncode, 0)

        swarm_worktree.remove_worktree(self.root, "prune-wip", force=True)
        swarm_worktree.remove_worktree(self.root, "prune-unmerged", force=True)

    def test_prune_worktrees_cleans_missing_directory_metadata(self):
        meta = swarm_worktree.create_worktree(self.root, "prune-missing")
        shutil.rmtree(Path(meta["path"]))
        swarm_worktree.prune_worktrees(self.root, dry_run=False)
        names = [item["name"] for item in swarm_worktree.list_worktrees(self.root)]
        self.assertNotIn("prune-missing", names)


if __name__ == "__main__":
    import unittest
    unittest.main()

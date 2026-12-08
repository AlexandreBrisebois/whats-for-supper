"""Tests for read-only SRP and multi-agent contention modularity audit."""
import subprocess
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from tests.git_fixture import IsolatedGitTestCase  # noqa: E402
import modularity_audit  # noqa: E402


def git(cwd: Path, *args: str) -> None:
    subprocess.run(["git", *args], cwd=cwd, check=True, capture_output=True, text=True)


class ModularityAuditTests(IsolatedGitTestCase):
    def setUp(self):
        super().setUp()
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        git(self.root, "init")
        git(self.root, "config", "user.email", "agent@example.com")
        git(self.root, "config", "user.name", "Agent")

    def tearDown(self):
        self._tmp.cleanup()
        super().tearDown()

    def write_lines(self, rel: str, count: int, header: str = "") -> Path:
        path = self.root / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        body = header.splitlines() if header else []
        body.extend(f"// line {i}" for i in range(count - len(body)))
        path.write_text("\n".join(body) + "\n", encoding="utf-8")
        return path

    def commit_all(self, msg: str) -> None:
        git(self.root, "add", ".")
        git(self.root, "commit", "-m", msg)

    def test_excludes_generated_coverage_and_bundled_openapi(self):
        self.write_lines("pwa/src/lib/api/generated/huge.ts", 2000)
        self.write_lines("pwa/coverage/coverage-final.json", 5000)
        self.write_lines("specs/openapi.yaml", 4000)
        self.write_lines("pwa/src/components/RealFeature.tsx", 300)
        self.commit_all("initial")

        report = modularity_audit.audit_repository(self.root, min_loc=200)
        paths = [c["path"] for c in report["candidates"]]
        self.assertEqual(paths, ["pwa/src/components/RealFeature.tsx"])

    def test_aggregates_csharp_partial_classes_and_detects_optional_null_ctors(self):
        ctor = (
            "namespace RecipeApi.Services;\n"
            "public partial class GiantService(A a, B b, C c, D d, E e, F f, G g, H? h = null, I? i = null) {"
        )
        self.write_lines("api/src/RecipeApi/Services/GiantService.cs", 120, ctor)
        self.write_lines(
            "api/src/RecipeApi/Services/GiantService.PartA.cs",
            180,
            "public partial class GiantService {",
        )
        self.write_lines(
            "api/src/RecipeApi/Services/GiantService.PartB.cs",
            160,
            "public partial class GiantService {",
        )
        self.commit_all("add giant partial cluster")

        report = modularity_audit.audit_repository(self.root, min_loc=300)
        self.assertEqual(len(report["candidates"]), 1)
        cand = report["candidates"][0]
        self.assertEqual(cand["path"], "api/src/RecipeApi/Services/GiantService.cs")
        self.assertEqual(cand["loc"], 460)
        self.assertEqual(len(cand["partial_files"]), 3)
        self.assertTrue(any("partial class across 3 files" in s for s in cand["smells"]))
        self.assertTrue(any("9 ctor deps" in s for s in cand["smells"]))
        self.assertTrue(any("2 '= null'" in s for s in cand["smells"]))

    def test_distinguishes_hot_bottleneck_from_low_churn_leaf_and_separates_tests(self):
        self.write_lines(
            "api/src/RecipeApi/Controllers/HotController.cs",
            320,
            "public class HotController(RecipeDbContext db) {",
        )
        self.write_lines("pwa/src/components/QuietLeafSheet.tsx", 650)
        self.write_lines("pwa/src/testing/giant.test.ts", 1600)
        self.commit_all("seed")

        # Simulate repeated cross-file commits touching HotController alongside peers
        for idx in range(10):
            self.write_lines(
                "api/src/RecipeApi/Controllers/HotController.cs",
                320 + idx,
                "public class HotController(RecipeDbContext db) {",
            )
            self.write_lines(f"pwa/src/features/peer_{idx}.ts", 20)
            self.commit_all(f"feature slice {idx}")

        report = modularity_audit.audit_repository(self.root, min_loc=250)
        by_path = {c["path"]: c for c in report["candidates"]}
        self.assertNotIn("pwa/src/testing/giant.test.ts", by_path)
        self.assertEqual(report["test_monoliths"][0]["path"], "pwa/src/testing/giant.test.ts")

        hot = by_path["api/src/RecipeApi/Controllers/HotController.cs"]
        leaf = by_path["pwa/src/components/QuietLeafSheet.tsx"]
        self.assertGreater(hot["friction_score"], leaf["friction_score"])
        self.assertTrue(hot["verdict_hint"].startswith("YES"))
        self.assertTrue(leaf["verdict_hint"].startswith("NO / DEFER"))

        # CLI JSON mode works cleanly
        rc = modularity_audit.main([
            "--root", str(self.root), "--area", "HotController", "--format", "json"
        ])
        self.assertEqual(rc, 0)

    def test_crap_branch_complexity_penalizes_untested_branching_over_tested_equivalent(self):
        branches_block = "\n".join(
            f"    if (x == {i} && y != {i}) {{ total += {i}; }}" for i in range(25)
        )
        untested_src = (
            "namespace RecipeApi.Services;\n"
            "public class UntestedBranchyService {\n"
            "  public int Compute(int x, int y) {\n"
            "    int total = 0;\n"
            f"{branches_block}\n"
            "    return total;\n"
            "  }\n"
        )
        tested_src = untested_src.replace("UntestedBranchyService", "TestedBranchyService")
        self.write_lines("api/src/RecipeApi/Services/UntestedBranchyService.cs", 260, untested_src)
        self.write_lines("api/src/RecipeApi/Services/TestedBranchyService.cs", 260, tested_src)
        self.write_lines(
            "api/src/RecipeApi.Tests/Services/TestedBranchyServiceTests.cs",
            30,
            "public class TestedBranchyServiceTests { void T() { _ = new TestedBranchyService(); } }",
        )
        self.commit_all("seed branchy services")

        report = modularity_audit.audit_repository(self.root, min_loc=250)
        by_path = {c["path"]: c for c in report["candidates"]}
        untested = by_path["api/src/RecipeApi/Services/UntestedBranchyService.cs"]
        tested = by_path["api/src/RecipeApi/Services/TestedBranchyService.cs"]

        self.assertFalse(untested["has_direct_test"])
        self.assertTrue(tested["has_direct_test"])
        self.assertGreaterEqual(untested["branches"], 35)
        self.assertEqual(untested["branches"], tested["branches"])
        self.assertTrue(any("CRAP risk:" in s for s in untested["smells"]))
        self.assertFalse(any("CRAP risk:" in s for s in tested["smells"]))
        self.assertGreater(untested["friction_score"], tested["friction_score"])
        self.assertIn("high-branching untested module", untested["verdict_hint"])


if __name__ == "__main__":
    import unittest
    unittest.main()

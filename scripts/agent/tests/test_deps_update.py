import importlib.util
import json
from pathlib import Path
import subprocess
import unittest


SCRIPT_PATH = Path(__file__).parents[1] / "deps_update.py"


def load_module():
    spec = importlib.util.spec_from_file_location("deps_update", SCRIPT_PATH)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def completed(code, output=""):
    return subprocess.CompletedProcess([], code, stdout=output, stderr="")


class VersionSelectionTests(unittest.TestCase):
    def setUp(self):
        self.module = load_module()

    def test_pick_stable_stays_within_major_by_default(self):
        versions = ["1.36.1", "1.39.0", "2.0.0", "2.1.0-preview.1"]
        self.assertEqual(self.module.pick_stable(versions, "1.36.1", False), "1.39.0")
        self.assertEqual(self.module.pick_stable(versions, "1.36.1", True), "2.0.0")

    def test_pick_stable_ignores_prereleases_and_older_versions(self):
        self.assertIsNone(self.module.pick_stable(["6.0.2", "6.0.4rc1"], "6.0.3", True))

    def test_major_change_is_flagged(self):
        update = self.module.Update("PDFtoImage", "5.4.0", "6.0.0")
        self.assertTrue(update.is_major)
        self.assertFalse(self.module.Update("x", "11.0.0-rc.3", "11.0.0").is_major)


class ParserTests(unittest.TestCase):
    def setUp(self):
        self.module = load_module()

    def test_parse_nuget_outdated_skips_unresolvable_latest(self):
        payload = json.dumps({"projects": [{"frameworks": [{"topLevelPackages": [
            {"id": "Google.GenAI", "requestedVersion": "2.2.0", "latestVersion": "2.3.0"},
            {"id": "Gone", "requestedVersion": "1.0.0", "latestVersion": "Not found at the sources"},
        ]}]}]})
        self.assertEqual(self.module.parse_nuget_outdated(payload),
                         {"Google.GenAI": ("2.2.0", "2.3.0")})

    def test_parse_index_versions(self):
        output = "PyYAML (6.0.4)\nAvailable versions: 6.0.4, 6.0.3, 5.4.1\n"
        self.assertEqual(self.module.parse_index_versions(output), ["6.0.4", "6.0.3", "5.4.1"])

    def test_rewrite_requirements_keeps_comments_and_unrelated_pins(self):
        text = "# tooling\nPyYAML==6.0.3\nother==1.0  # pinned\n"
        updates = [self.module.Update("pyyaml", "6.0.3", "6.0.4")]
        self.assertEqual(self.module.rewrite_requirements(text, updates),
                         "# tooling\nPyYAML==6.0.4\nother==1.0  # pinned\n")

    def test_conflict_summary_extracts_peer_constraint(self):
        output = "npm error code ERESOLVE\nnpm error Found: react@19.3.1\n" \
                 "npm error peer react@\"^18\" from some-lib@2.0.0\nnoise\n"
        summary = self.module.conflict_summary(output)
        self.assertIn("Found: react@19.3.1", summary)
        self.assertIn('peer react@"^18" from some-lib@2.0.0', summary)


class OrchestrationTests(unittest.TestCase):
    def setUp(self):
        self.module = load_module()

    def test_apply_with_passes_resolves_ordering_and_reports_blocked(self):
        updates = [self.module.Update(name, "1.0.0", "1.1.0") for name in ("npgsql", "efcore", "bad")]
        applied = set()

        def attempt(batch):
            names = {update.package for update in batch}
            if "bad" in names or ("npgsql" in names and "efcore" not in applied | names):
                return completed(1, "error NU1605: Detected package downgrade")
            applied.update(names)
            return completed(0)

        self.module.apply_with_passes(updates, attempt)
        status = {update.package: update.status for update in updates}
        self.assertEqual(status, {"npgsql": "updated", "efcore": "updated", "bad": "blocked"})
        self.assertIn("NU1605", updates[2].note)

    def test_validation_checks_follow_changed_ecosystems(self):
        projects = {project.name: project for project in self.module.PROJECTS}
        results = [
            self.module.ProjectResult(projects["pwa"], [self.module.Update(
                "@microsoft/kiota-abstractions", "1.0.0-preview.114", "1.0.0-preview.115",
                status="updated")]),
            self.module.ProjectResult(projects["api"], [self.module.Update(
                "Moq", "4.21.0", "5.0.0", status="blocked")]),
        ]
        self.assertEqual(self.module.validation_checks(results),
                         ["format:check:pwa", "lint:pwa", "typecheck", "test:unit",
                          "gen:client:check"])

    def test_select_projects_rejects_unknown_names(self):
        with self.assertRaises(SystemExit):
            self.module.select_projects("pwa,nope")
        self.assertEqual([p.name for p in self.module.select_projects("pwa, api")], ["api", "pwa"])


if __name__ == "__main__":
    unittest.main()

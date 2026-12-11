"""Versions written in several places must agree, and every source must stay updatable."""
import json
from pathlib import Path
import re
import shutil
import tempfile
import unittest

import yaml


ROOT = Path(__file__).resolve().parents[3]

# Each group lists every (file, pattern) that must carry the same value.
VERSION = r"([0-9]+\.[0-9]+\.[0-9]+)"
LINKED = {
    "Node": [
        (".nvmrc", rf"^v?{VERSION}"),
        ("pwa/Dockerfile", rf"^FROM node:{VERSION}-"),
    ],
    "npm": [
        ("pwa/package.json", rf'"packageManager": "npm@{VERSION}"'),
        ("pwa/Dockerfile", rf"npm@{VERSION}"),
        (".github/actions/setup-pwa/action.yml", rf"npm@{VERSION}"),
        ("tasks/setup.yml", rf"npm@{VERSION}"),
        ("scripts/ci/production-browser.cjs", rf"npm !== '{VERSION}'"),
        ("scripts/ci/production-browser.cjs", rf"and npm {VERSION}"),
    ],
    # global.json may name a prerelease of the SDK; only the numeric version is linked.
    ".NET SDK": [
        ("global.json", rf'"version": "{VERSION}'),
        ("api/Dockerfile", rf"dotnet/sdk:{VERSION}-"),
        (".github/actions/setup-api/action.yml", rf"dotnet-version: '{VERSION}'"),
        (".github/workflows/codeql.yml", rf"dotnet-version: '{VERSION}'"),
    ],
    "Task": [
        (".github/workflows/validate.yml", rf"@go-task/cli@{VERSION}"),
    ],
    "pgvector image": [
        ("docker/compose/infrastructure.yml", r"pgvector/pgvector:([\w.-]+)"),
        ("release-template/synology/compose.yaml", r"pgvector/pgvector:([\w.-]+)"),
        (".github/workflows/validate.yml", r"pgvector/pgvector:([\w.-]+)@sha256:[0-9a-f]{64}"),
    ],
    "Postgres major": [
        ("docker/compose/infrastructure.yml", r"pgvector/pgvector:[\w.]+-pg([0-9]+)"),
        ("api/database/Dockerfile", r"^FROM postgres:([0-9]+)\."),
    ],
    "Traefik": [
        ("docker/compose/infrastructure.yml", rf"image: traefik:v{VERSION}"),
        ("release-template/synology/compose.yaml", rf"image: traefik:v{VERSION}"),
    ],
    "cloudflared": [
        ("docker/compose/production-overrides.yml", rf"cloudflare/cloudflared:{VERSION}"),
        ("release-template/synology/compose.tunnel.yaml", rf"cloudflare/cloudflared:{VERSION}"),
        ("release-template/synology/cloudflared/compose.yaml", rf"cloudflare/cloudflared:{VERSION}"),
    ],
}


def mismatches(root):
    """Return one message per linked group that disagrees or can no longer be found."""
    problems = []
    for name, places in LINKED.items():
        found = {}
        for file, pattern in places:
            values = re.findall(pattern, (root / file).read_text(), re.MULTILINE)
            if not values:
                problems.append(f"{name}: no version found in {file}")
            for value in values:
                found.setdefault(value, set()).add(file)
        if len(found) > 1:
            detail = "; ".join(f"{value} in {', '.join(sorted(files))}" for value, files in sorted(found.items()))
            problems.append(f"{name}: linked copies disagree ({detail})")
    return problems


class LinkedVersionTests(unittest.TestCase):
    def test_linked_copies_agree(self):
        self.assertEqual([], mismatches(ROOT))

    def test_a_partial_bump_of_any_single_copy_is_reported(self):
        files = {file for places in LINKED.values() for file, _ in places}
        for name, places in LINKED.items():
            for file, pattern in places:
                with self.subTest(group=name, file=file), tempfile.TemporaryDirectory() as temp:
                    root = Path(temp)
                    for source in files:
                        (root / source).parent.mkdir(parents=True, exist_ok=True)
                        shutil.copy(ROOT / source, root / source)
                    text = (root / file).read_text()
                    match = re.search(pattern, text, re.MULTILINE)
                    (root / file).write_text(text[:match.start(1)] + "99" + text[match.start(1):])
                    self.assertTrue(any(problem.startswith(f"{name}:") for problem in mismatches(root)))

    def test_every_pull_request_runs_this_check(self):
        job = yaml.safe_load((ROOT / ".github/workflows/validate.yml").read_text())["jobs"]["linked-versions"]
        self.assertNotIn("if", job)
        self.assertNotIn("needs", job)
        self.assertIn("python3 -B -m unittest scripts.agent.tests.test_linked_versions",
                      [step.get("run") for step in job["steps"]])

    def test_manual_bumps_are_documented(self):
        text = (ROOT / "docs/dependency-versions.md").read_text()
        self.assertIn("## Manual bumps", text)
        node = (ROOT / ".nvmrc").read_text().strip()
        npm = json.loads((ROOT / "pwa/package.json").read_text())["packageManager"].split("@")[1]
        self.assertIn(node, text)
        self.assertIn(npm, text)


class DependabotCoverageTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        config = yaml.safe_load((ROOT / ".github/dependabot.yml").read_text())
        cls.entries = {entry["package-ecosystem"]: entry for entry in config["updates"]}
        assert len(cls.entries) == len(config["updates"]), "one entry per ecosystem"

    def directories(self, ecosystem):
        entry = self.entries[ecosystem]
        return entry.get("directories") or [entry["directory"]]

    def test_every_version_source_has_an_entry(self):
        expected = {
            "nuget": ["/api/"], "npm": ["/pwa/"], "github-actions": ["/"],
            "docker": ["/api", "/api/database", "/pwa"],
            "docker-compose": ["/release-template/synology", "/release-template/synology/cloudflared"],
            "dotnet-sdk": ["/"], "pip": ["/scripts"], "pre-commit": ["/"],
        }
        self.assertEqual(expected, {name: self.directories(name) for name in self.entries})

    def test_no_current_schedule_slows(self):
        self.assertEqual("daily", self.entries["nuget"]["schedule"]["interval"])
        self.assertEqual("daily", self.entries["npm"]["schedule"]["interval"])
        for name, entry in self.entries.items():
            with self.subTest(ecosystem=name):
                self.assertIn(entry["schedule"]["interval"], {"daily", "weekly"})

    def test_minor_and_patch_are_grouped_for_version_updates_only(self):
        # Without applies-to, a group leaves security updates ungrouped and undelayed.
        for name, entry in self.entries.items():
            with self.subTest(ecosystem=name):
                self.assertEqual({"minor-and-patch": {"patterns": ["*"], "update-types": ["minor", "patch"]}},
                                 entry["groups"])
                self.assertNotIn("cooldown", entry)

    def test_ignores_are_limited_to_majors_that_need_a_plan(self):
        ignored = {name: {item["dependency-name"]: item["update-types"] for item in entry.get("ignore", [])}
                   for name, entry in self.entries.items() if entry.get("ignore")}
        major = ["version-update:semver-major"]
        database = {"postgres": major, "pgvector/pgvector": major}
        self.assertEqual({"npm": {"eslint": major}, "docker": database, "docker-compose": database}, ignored)


if __name__ == "__main__":
    unittest.main()

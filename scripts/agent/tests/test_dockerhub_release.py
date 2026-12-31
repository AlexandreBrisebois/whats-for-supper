import importlib.util
import subprocess
import unittest
from pathlib import Path
from unittest.mock import patch


ROOT = Path(__file__).resolve().parents[3]
HELPER_PATH = ROOT / "scripts/agent/dockerhub_release.py"
WORKFLOW_PATH = ROOT / ".github/workflows/publish-dockerhub.yml"


def load_helper():
    spec = importlib.util.spec_from_file_location("dockerhub_release", HELPER_PATH)
    module = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    spec.loader.exec_module(module)
    return module


class DockerHubReleaseHelperTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.release = load_helper()

    def test_accepts_stable_and_beta_tags_and_strips_only_trigger_prefix(self):
        self.assertEqual(
            "1.2.3", self.release.image_version("dockerhub/v1.2.3")
        )
        self.assertEqual(
            "1.2.3-beta.1", self.release.image_version("dockerhub/v1.2.3-beta.1")
        )

    def test_rejects_malformed_tags(self):
        for tag in (
            "v1.2.3",
            "dockerhub/v1.2",
            "dockerhub/v1.2.3-rc.1",
            "dockerhub/v1.2.3-beta.0",
            "dockerhub/v01.2.3",
            "dockerhub/v1.2.3-beta.01",
        ):
            with self.subTest(tag=tag):
                with self.assertRaises(ValueError):
                    self.release.image_version(tag)

    def test_calculates_next_stable_and_beta_by_semver_precedence(self):
        tags = [
            "dockerhub/v0.9.9",
            "dockerhub/v1.2.3-beta.2",
            "dockerhub/v1.2.3-beta.10",
            "dockerhub/v1.2.2",
        ]
        self.assertEqual("1.2.3", self.release.next_version(tags, "stable"))
        self.assertEqual("1.2.3-beta.11", self.release.next_version(tags, "beta"))
        self.assertEqual("0.1.0", self.release.next_version([], "stable"))
        self.assertEqual("0.1.0-beta.1", self.release.next_version([], "beta"))

    def test_stable_precedence_advances_patch_for_both_kinds(self):
        tags = ["dockerhub/v1.2.3", "dockerhub/v1.2.3-beta.9"]
        self.assertEqual("1.2.4", self.release.next_version(tags, "stable"))
        self.assertEqual("1.2.4-beta.1", self.release.next_version(tags, "beta"))

    def test_explicit_package_bumps_reset_or_set_the_beta_number(self):
        tags = ["dockerhub/v1.2.3-beta.4", "dockerhub/v1.2.2"]
        self.assertEqual(
            "1.2.4-beta.1", self.release.next_beta_version(tags, package_bump="patch")
        )
        self.assertEqual(
            "1.3.0-beta.2", self.release.next_beta_version(
                tags, package_bump="minor", beta_number=2
            )
        )
        self.assertEqual(
            "2.0.0-beta.1", self.release.next_beta_version(tags, package_bump="major")
        )

    def test_explicit_beta_bump_never_changes_the_package_version(self):
        self.assertEqual(
            "1.2.3-beta.5",
            self.release.next_beta_version(
                ["dockerhub/v1.2.3-beta.4"], beta_bump=True
            ),
        )

    def test_explicit_beta_bump_requires_a_current_beta_release(self):
        with self.assertRaisesRegex(
            self.release.ReleasePreflightError, "requires the latest Docker Hub release to be beta"
        ):
            self.release.next_beta_version(["dockerhub/v1.2.3"], beta_bump=True)

    def test_beta_number_requires_a_package_bump_and_is_positive(self):
        with self.assertRaisesRegex(ValueError, "requires --package-bump"):
            self.release.next_beta_version(["dockerhub/v1.2.3-beta.4"], beta_number=2)
        with self.assertRaisesRegex(ValueError, "positive integer"):
            self.release.next_beta_version(
                ["dockerhub/v1.2.3-beta.4"], package_bump="patch", beta_number=0
            )

    def test_invalid_or_existing_targets_fail_before_tag_creation(self):
        with self.assertRaises(ValueError):
            self.release.validate_target("1.2.3-rc.1")
        with self.assertRaises(self.release.ReleasePreflightError):
            self.release.require_annotated_tag_object("commit")
        with self.assertRaises(self.release.ReleasePreflightError):
            self.release.assert_target_absent(
                "dockerhub/v1.2.3", {"dockerhub/v1.2.3"}, set()
            )
        with self.assertRaises(self.release.ReleasePreflightError):
            self.release.assert_target_absent(
                "dockerhub/v1.2.3", set(), {"dockerhub/v1.2.3"}
            )

    def test_dirty_worktree_stops_before_annotated_tag_creation(self):
        def output(*args):
            if args[:2] == ("tag", "--list"):
                return ""
            if args[:2] == ("status", "--porcelain"):
                return " M Taskfile.yml"
            self.fail(f"unexpected git output: {args}")

        with (
            patch.object(self.release, "git_run") as git_run,
            patch.object(self.release, "git_output", side_effect=output),
            patch.object(self.release, "remote_tags", return_value=set()),
        ):
            with self.assertRaises(self.release.ReleasePreflightError):
                self.release.create_tag("stable")

        git_run.assert_called_once_with("fetch", "origin", "main", "--tags", "--quiet")

    def test_main_creates_stable_tags_and_other_branches_create_beta_tags(self):
        self.assertEqual("stable", self.release.release_kind_for_branch("main"))
        self.assertEqual("beta", self.release.release_kind_for_branch("feature/docker-release"))

    def test_stable_requires_main_but_beta_requires_a_non_main_branch(self):
        self.release.assert_branch_matches_release_kind("main", "stable")
        self.release.assert_branch_matches_release_kind("feature/docker-release", "beta")

        with self.assertRaisesRegex(self.release.ReleasePreflightError, "main branch"):
            self.release.assert_branch_matches_release_kind("feature/docker-release", "stable")
        with self.assertRaisesRegex(self.release.ReleasePreflightError, "non-main branch"):
            self.release.assert_branch_matches_release_kind("main", "beta")

    def test_taskfile_routes_tagging_by_current_branch(self):
        import sys
        if str(ROOT / "scripts/agent") not in sys.path:
            sys.path.insert(0, str(ROOT / "scripts/agent"))
        from taskfile_loader import load_taskfile_tasks
        cmds = load_taskfile_tasks(ROOT)["tag"]["cmds"]
        self.assertIn('"{{.PYTHON}}" -B scripts/agent/dockerhub_release.py auto {{.CLI_ARGS}}', cmds)


class TagRequiresGreenRunTests(unittest.TestCase):
    SHA = "a" * 40
    REPOSITORY = "owner/repository"

    @classmethod
    def setUpClass(cls):
        cls.release = load_helper()

    def run_info(self, **changes):
        return {"head_sha": self.SHA, "event": "push", "status": "completed",
                "conclusion": "success", "head_branch": "main",
                "head_repository": {"full_name": self.REPOSITORY}, **changes}

    def state(self, runs, channel="stable"):
        return self.release.ci_state(runs, self.REPOSITORY, self.SHA, channel)[0]

    def test_successful_push_run_on_the_matching_channel_is_green(self):
        self.assertEqual("green", self.state([self.run_info(conclusion="failure"), self.run_info()]))
        self.assertEqual("green", self.state([self.run_info(head_branch="feature/x")], "beta"))

    def test_runs_for_another_commit_event_branch_or_fork_do_not_count(self):
        for runs in ([], [self.run_info(head_branch="feature/x")], [self.run_info(head_sha="b" * 40)],
                     [self.run_info(event="pull_request")],
                     [self.run_info(head_repository={"full_name": "fork/repository"})]):
            with self.subTest(runs=runs):
                self.assertEqual("missing", self.state(runs))

    def test_unfinished_and_unsuccessful_runs_are_not_green(self):
        for status in ("queued", "in_progress"):
            with self.subTest(status=status):
                self.assertEqual("running", self.state([self.run_info(status=status, conclusion=None)]))
        for conclusion in ("failure", "cancelled", "timed_out"):
            with self.subTest(conclusion=conclusion):
                self.assertEqual("failed", self.state([self.run_info(conclusion=conclusion)]))

    def test_unreachable_or_unreadable_github_is_refused(self):
        import io
        import urllib.error
        failures = [urllib.error.URLError("offline"), TimeoutError(),
                    urllib.error.HTTPError("u", 403, "rate limited", {}, None)]
        bodies = [b"not json", b"{}"]
        for failure in failures + bodies:
            behaviour = ({"side_effect": lambda *a, **k: io.BytesIO(failure)} if isinstance(failure, bytes)
                         else {"side_effect": failure})
            with self.subTest(failure=failure), patch("urllib.request.urlopen", **behaviour), \
                    patch("builtins.print"):
                with self.assertRaisesRegex(self.release.ReleasePreflightError, "Could not check CI"):
                    self.release.wait_for_green_run(
                        self.REPOSITORY, self.SHA, "stable", sleep=lambda _: None, clock=lambda: 0)

    def test_repository_comes_from_the_origin_url(self):
        for url in ("git@github.com:owner/repository.git", "https://github.com/owner/repository",
                    "ssh://git@github.com/owner/repository.git"):
            with self.subTest(url=url):
                self.assertEqual(self.REPOSITORY, self.release.github_repository(url))
        with self.assertRaises(self.release.ReleasePreflightError):
            self.release.github_repository("https://example.com/owner/repository.git")

class TagWaitTests(unittest.TestCase):
    SHA = "a" * 40
    REPOSITORY = "owner/repository"

    @classmethod
    def setUpClass(cls):
        cls.release = load_helper()

    def run_info(self, **changes):
        return {"id": 7, "html_url": "https://github.com/owner/repository/actions/runs/7",
                "head_sha": self.SHA, "event": "push", "status": "completed",
                "conclusion": "success", "head_branch": "main",
                "head_repository": {"full_name": self.REPOSITORY}, **changes}

    def running(self):
        return self.run_info(status="in_progress", conclusion=None)

    def wait(self, *responses):
        """Replay one fetch result per poll against a clock that only sleeping advances."""
        now = [0]
        self.sleeps = []

        def sleep(seconds):
            self.sleeps.append(seconds)
            now[0] += seconds

        replies = list(responses)

        def fetch(*_):
            reply = replies.pop(0) if len(replies) > 1 else replies[0]
            if isinstance(reply, Exception):
                raise reply
            return reply

        with patch.object(self.release, "fetch_runs", side_effect=fetch), patch("builtins.print"):
            self.release.wait_for_green_run(
                self.REPOSITORY, self.SHA, "stable", sleep=sleep, clock=lambda: now[0])

    def test_waits_through_a_missing_then_running_run_until_it_succeeds(self):
        self.wait([], [self.running()], [self.running()], [self.run_info()])
        self.assertEqual([60, 60, 60], self.sleeps)

    def test_a_failed_run_stops_the_wait_with_the_failure_details(self):
        with patch.object(self.release, "failure_report", return_value="job X: boom") as report:
            with self.assertRaisesRegex(self.release.ReleasePreflightError, "(?s)failure.*job X: boom"):
                self.wait([self.running()], [self.run_info(conclusion="failure")])
        report.assert_called_once_with(self.REPOSITORY, [self.run_info(conclusion="failure")])

    def test_gives_up_when_no_run_ever_appears(self):
        with self.assertRaisesRegex(self.release.ReleasePreflightError, "No CI run"):
            self.wait([])
        self.assertEqual(self.release.MISSING_RUN_SECONDS, sum(self.sleeps))

    def test_gives_up_on_a_run_that_never_finishes(self):
        with self.assertRaisesRegex(self.release.ReleasePreflightError, "still running after"):
            self.wait([self.running()])
        self.assertEqual(self.release.WAIT_TIMEOUT_SECONDS, sum(self.sleeps))

    def test_tolerates_a_brief_outage_but_not_a_lasting_one(self):
        self.wait(TimeoutError(), TimeoutError(), [self.run_info()])
        with self.assertRaisesRegex(self.release.ReleasePreflightError, "Could not check CI"):
            self.wait(TimeoutError())
        self.assertEqual(self.release.MAX_FETCH_ERRORS - 1, len(self.sleeps))

    def test_failure_report_names_the_job_step_error_and_log(self):
        replies = {
            "actions/runs/7/jobs?per_page=100": {"jobs": [
                {"id": 1, "name": "API tests", "conclusion": "success", "steps": []},
                {"id": 2, "name": "PWA lint", "conclusion": "failure",
                 "html_url": "https://example/job/2",
                 "steps": [{"name": "Install", "conclusion": "success"},
                           {"name": "Run lint", "conclusion": "failure"}]}]},
            "check-runs/2/annotations": [
                {"annotation_level": "warning", "message": "old node"},
                {"annotation_level": "failure", "message": "Unexpected any"}],
        }
        log = subprocess.CompletedProcess([], 0, stdout="line 1\nerror TS2345\n", stderr="")
        with patch.object(self.release, "github_json", side_effect=lambda repo, path: replies[path]), \
                patch.object(self.release.subprocess, "run", return_value=log):
            report = self.release.failure_report(self.REPOSITORY, [self.run_info(conclusion="failure")])
        for expected in ("actions/runs/7", "PWA lint", "Run lint", "Unexpected any", "error TS2345"):
            self.assertIn(expected, report)
        for unwanted in ("API tests", "old node", "Install"):
            self.assertNotIn(unwanted, report)

    def test_log_excerpt_ends_at_each_error_and_drops_the_cleanup_after_it(self):
        stamp = "2026-01-01T00:00:00.0000000Z "
        log = "".join(f"{job}\tUNKNOWN STEP\t{stamp}{text}\n" for job, text in (
            [("lint", f"setup {n}") for n in range(50)]
            + [("lint", "the real reason"), ("lint", "##[error]exit 1"), ("lint", "Post job cleanup.")]
            + [("build", "missing SDK"), ("build", "##[error]exit 155"), ("build", "git version")]))
        excerpt = "\n".join(self.release.log_excerpt(log))
        for expected in ("lint", "the real reason", "##[error]exit 1", "build", "missing SDK"):
            self.assertIn(expected, excerpt)
        for unwanted in ("Post job cleanup", "git version", "setup 0\n", "UNKNOWN STEP", stamp):
            self.assertNotIn(unwanted, excerpt)

    def test_log_excerpt_falls_back_to_the_end_of_an_unmarked_log(self):
        self.assertEqual(["a", "b"], self.release.log_excerpt("a\nb\n"))

    def test_failure_report_survives_missing_details(self):
        with patch.object(self.release, "github_json", side_effect=TimeoutError()), \
                patch.object(self.release.subprocess, "run", side_effect=FileNotFoundError()):
            report = self.release.failure_report(self.REPOSITORY, [self.run_info(conclusion="failure")])
        self.assertIn("actions/runs/7", report)

    def create_tag(self, remote=(set(), set()), answer="y", ci=None):
        outputs = {("status", "--porcelain", "--untracked-files=all"): "",
                   ("branch", "--show-current"): "main",
                   ("tag", "--list", "dockerhub/v*"): "",
                   ("rev-parse", "HEAD"): self.SHA,
                   ("remote", "get-url", "origin"): "git@github.com:owner/repository.git"}
        events = []
        with (
            patch.object(self.release, "git_run",
                         side_effect=lambda *a: events.append(a[0])),
            patch.object(self.release, "git_output", side_effect=lambda *args: outputs[args]),
            patch.object(self.release, "remote_tags", side_effect=list(remote)),
            patch.object(self.release, "wait_for_green_run",
                         side_effect=ci or (lambda *a: events.append(("wait", *a)))),
            patch.object(self.release.sys.stdin, "isatty", return_value=True),
            patch("builtins.input", side_effect=lambda *_: events.append("prompt") or answer),
            patch("builtins.print"),
        ):
            try:
                self.release.create_tag("stable")
            finally:
                self.events = [e for e in events if e not in {"fetch", "merge-base"}]

    def test_confirms_first_then_waits_and_tags_the_checked_commit(self):
        self.create_tag()
        waited = ("wait", self.REPOSITORY, self.SHA, "stable")
        self.assertEqual(["prompt", waited, "tag", "push"], self.events)

    def test_declining_does_not_wait(self):
        self.create_tag(answer="n")
        self.assertEqual(["prompt"], self.events)

    def test_a_tag_taken_while_waiting_is_not_reused(self):
        with self.assertRaisesRegex(self.release.ReleasePreflightError, "already exists"):
            self.create_tag(remote=(set(), {"dockerhub/v0.1.0"}))
        self.assertEqual(["prompt", ("wait", self.REPOSITORY, self.SHA, "stable")], self.events)

    def test_a_failed_wait_creates_no_tag(self):
        def fail(*_):
            raise self.release.ReleasePreflightError("CI did not succeed")

        with self.assertRaises(self.release.ReleasePreflightError):
            self.create_tag(ci=fail)
        self.assertEqual(["prompt"], self.events)


class DockerHubWorkflowContractTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.workflow = WORKFLOW_PATH.read_text()

    def test_tag_only_workflow_has_the_expected_trigger_and_destinations(self):
        self.assertIn("tags:\n      - 'dockerhub/v*'", self.workflow)
        self.assertNotIn("workflow_dispatch:", self.workflow)
        self.assertNotIn("pull_request:", self.workflow)
        self.assertNotIn("branches:", self.workflow)
        for image in (
            "brisebois/whats-for-supper-api",
            "brisebois/whats-for-supper-pwa",
            "brisebois/whats-for-supper-db-migration",
            "brisebois/whats-for-supper-dietitian-canadian-food-guide",
        ):
            self.assertIn(image, self.workflow)

    def test_workflow_enforces_immutable_multi_arch_publication_preflight(self):
        self.assertIn("linux/amd64,linux/arm64", self.workflow)
        self.assertIn('git rev-parse -q --verify "refs/tags/$TAG^{tag}"', self.workflow)
        self.assertNotIn("EVENT_SHA", self.workflow)
        self.assertNotIn('"$tag_object" != "$EVENT_SHA"', self.workflow)
        self.assertIn('if [[ "$VERSION" == *-beta.* ]]', self.workflow)
        self.assertIn("git merge-base --is-ancestor \"$tag_commit\" origin/main", self.workflow)
        self.assertIn("DOCKERHUB_USERNAME", self.workflow)
        self.assertIn("DOCKERHUB_TOKEN", self.workflow)
        self.assertIn("github.actor == vars.DOCKERHUB_PUBLISHER_GITHUB_LOGIN", self.workflow)
        self.assertIn("environment: dockerhub-publish", self.workflow)
        self.assertIn("hub.docker.com/v2/repositories", self.workflow)
        self.assertNotIn(":latest", self.workflow)
        self.assertNotIn("192.168.1.226", self.workflow)
        self.assertNotIn("self-hosted", self.workflow)

    def test_workflow_accepts_beta_tags_from_non_main_branches(self):
        self.assertIn("Beta Docker Hub tag accepted from its source branch.", self.workflow)
        self.assertIn("Stable Docker Hub tags must point to a commit reachable from origin/main.", self.workflow)

    def test_preflight_checks_credentials_and_tags_once_before_the_matrix(self):
        preflight, publish = self.workflow.split("  publish:\n", 1)
        self.assertIn("DOCKERHUB_USERNAME", preflight)
        self.assertIn("DOCKERHUB_TOKEN", preflight)
        self.assertIn("Reject existing Docker Hub image tags", preflight)
        self.assertIn("publish-preflight", preflight)
        self.assertNotIn("Require Docker Hub credentials", publish)
        self.assertNotIn("Reject existing Docker Hub image tag", publish)


if __name__ == "__main__":
    unittest.main()

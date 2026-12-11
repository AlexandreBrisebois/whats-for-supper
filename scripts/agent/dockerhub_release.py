#!/usr/bin/env python3
"""Preflight and create immutable Docker Hub release trigger tags."""

import argparse
import http.client
import importlib.util
import json
from pathlib import Path
import re
import subprocess
import sys
import time
import urllib.request


VERSION_RE = re.compile(
    r"^(?P<major>0|[1-9][0-9]*)\.(?P<minor>0|[1-9][0-9]*)\.(?P<patch>0|[1-9][0-9]*)"
    r"(?:-beta\.(?P<beta>[1-9][0-9]*))?$"
)
TRIGGER_PREFIX = "dockerhub/v"
ORIGIN_RE = re.compile(r"github\.com[:/](?P<repository>[^/]+/[^/]+?)(?:\.git)?/?$")
CANDIDATE_PATH = Path(__file__).resolve().parents[1] / "ci/image-candidate.py"
# Anonymous GitHub reads are limited to 60 an hour, so a wait polls once a minute.
POLL_SECONDS = 60
MISSING_RUN_SECONDS = 5 * 60
WAIT_TIMEOUT_SECONDS = 60 * 60
MAX_FETCH_ERRORS = 5
LOG_CONTEXT_LINES = 20
FETCH_FAILURES = (OSError, http.client.HTTPException, ValueError, KeyError)


def load_eligible():
    # The publish workflow decides run reuse with this rule; the tag gate must agree.
    spec = importlib.util.spec_from_file_location("image_candidate", CANDIDATE_PATH)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.eligible


eligible = load_eligible()


class ReleasePreflightError(RuntimeError):
    pass


def parse_version(version):
    match = VERSION_RE.fullmatch(version)
    if not match:
        raise ValueError(f"Invalid Docker Hub release version: {version}")
    groups = match.groupdict()
    return (
        int(groups["major"]),
        int(groups["minor"]),
        int(groups["patch"]),
        None if groups["beta"] is None else int(groups["beta"]),
    )


def image_version(tag):
    if not tag.startswith(TRIGGER_PREFIX):
        raise ValueError(f"Invalid Docker Hub trigger tag: {tag}")
    version = tag[len(TRIGGER_PREFIX) :]
    parse_version(version)
    return version


def validate_target(version):
    parse_version(version)
    return f"{TRIGGER_PREFIX}{version}"


def version_precedence(version):
    major, minor, patch, beta = parse_version(version)
    # A stable release has higher SemVer precedence than a beta of its version.
    return major, minor, patch, 1 if beta is None else 0, beta or 0


def next_version(tags, kind):
    versions = []
    for tag in tags:
        try:
            versions.append(image_version(tag))
        except ValueError:
            continue

    if not versions:
        return "0.1.0" if kind == "stable" else "0.1.0-beta.1"

    latest = max(versions, key=version_precedence)
    major, minor, patch, beta = parse_version(latest)
    if beta is None:
        patch += 1
        return f"{major}.{minor}.{patch}" if kind == "stable" else f"{major}.{minor}.{patch}-beta.1"
    if kind == "stable":
        return f"{major}.{minor}.{patch}"
    return f"{major}.{minor}.{patch}-beta.{beta + 1}"


def release_versions(tags):
    versions = []
    for tag in tags:
        try:
            versions.append(image_version(tag))
        except ValueError:
            continue
    return versions


def next_beta_version(tags, package_bump=None, beta_bump=False, beta_number=None):
    """Choose an explicit beta target without silently changing the requested axis."""
    if beta_number is not None:
        if package_bump is None:
            raise ValueError("--beta requires --package-bump")
        if beta_number < 1:
            raise ValueError("--beta must be a positive integer")
    if beta_bump and (package_bump is not None or beta_number is not None):
        raise ValueError("--beta-bump cannot be combined with --package-bump or --beta")

    versions = release_versions(tags)
    latest = max(versions, key=version_precedence) if versions else None

    if beta_bump:
        if latest is None or parse_version(latest)[3] is None:
            raise ReleasePreflightError(
                "--beta-bump requires the latest Docker Hub release to be beta."
            )
        major, minor, patch, beta = parse_version(latest)
        return f"{major}.{minor}.{patch}-beta.{beta + 1}"

    if package_bump is None:
        return next_version(tags, "beta")

    major, minor, patch, _ = parse_version(latest) if latest else (0, 0, 0, None)
    if package_bump == "major":
        major, minor, patch = major + 1, 0, 0
    elif package_bump == "minor":
        minor, patch = minor + 1, 0
    else:
        patch += 1
    beta = beta_number if beta_number is not None else 1
    return f"{major}.{minor}.{patch}-beta.{beta}"


def release_kind_for_branch(branch):
    """Main is stable; every named non-main branch publishes a beta."""
    return "stable" if branch == "main" else "beta"


def assert_branch_matches_release_kind(branch, kind):
    if not branch:
        raise ReleasePreflightError("Docker Hub release tags require a named branch.")
    if kind == "stable" and branch != "main":
        raise ReleasePreflightError("Stable Docker Hub releases must be created from the main branch.")
    if kind == "beta" and branch == "main":
        raise ReleasePreflightError("Beta Docker Hub releases must be created from a non-main branch.")


def require_annotated_tag_object(object_type):
    if object_type != "tag":
        raise ReleasePreflightError("Docker Hub release tags must be annotated tags.")


def assert_target_absent(tag, local_tags, remote_tags):
    if tag in local_tags:
        raise ReleasePreflightError(f"Docker Hub release tag already exists locally: {tag}")
    if tag in remote_tags:
        raise ReleasePreflightError(f"Docker Hub release tag already exists on origin: {tag}")


def git_output(*args):
    return subprocess.run(
        ["git", *args], check=True, text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE
    ).stdout.strip()


def git_run(*args):
    subprocess.run(["git", *args], check=True)


def remote_tags():
    output = git_output("ls-remote", "--tags", "origin", "refs/tags/dockerhub/v*")
    tags = set()
    for line in output.splitlines():
        parts = line.split("\t", 1)
        if len(parts) != 2 or parts[1].endswith("^{}"):
            continue
        tags.add(parts[1].removeprefix("refs/tags/"))
    return tags


def github_repository(origin_url):
    match = ORIGIN_RE.search(origin_url)
    if not match:
        raise ReleasePreflightError("Could not check CI: origin is not a GitHub repository.")
    return match["repository"]


def github_json(repository, path):
    # Anonymous read of a public repository: no token is needed, stored or printed.
    request = urllib.request.Request(
        f"https://api.github.com/repos/{repository}/{path}",
        headers={"Accept": "application/vnd.github+json", "User-Agent": "release-preflight"},
    )
    with urllib.request.urlopen(request, timeout=30) as response:
        return json.load(response)


def fetch_runs(repository, commit):
    return github_json(
        repository, f"actions/workflows/ci.yml/runs?head_sha={commit}&event=push&per_page=100"
    )["workflow_runs"]


def ci_state(runs, repository, commit, channel):
    """Return ("green" | "missing" | "running" | "failed", the runs for this commit and channel)."""
    # Same identity rules as eligible(), ignoring the outcome, to say why it is not releasable.
    matching = [run for run in runs
                if eligible({**run, "status": "completed", "conclusion": "success"},
                            commit, channel, repository)]
    if any(eligible(run, commit, channel, repository) for run in runs):
        return "green", matching
    if not matching:
        return "missing", matching
    if any(run.get("status") != "completed" for run in matching):
        return "running", matching
    return "failed", matching


def missing_message(channel):
    return f"No CI run for this commit on the {channel} channel. Push the branch and wait for CI."


def failed_message(runs):
    outcomes = ", ".join(sorted({str(run.get("conclusion")) for run in runs}))
    return f"CI did not succeed for this commit ({outcomes})."


def job_errors(repository, run):
    lines = []
    for job in github_json(repository, f"actions/runs/{run['id']}/jobs?per_page=100")["jobs"]:
        if job.get("conclusion") in {"success", "skipped", None}:
            continue
        lines.append(f"  Job {job['name']}: {job['conclusion']} {job.get('html_url', '')}".rstrip())
        lines += [f"    Step: {step['name']}" for step in job.get("steps", [])
                  if step.get("conclusion") == "failure"]
        lines += [f"    Error: {note['message']}"
                  for note in github_json(repository, f"check-runs/{job['id']}/annotations")
                  if note.get("annotation_level") == "failure"]
    return lines


def log_excerpt(log):
    """The lines leading up to each error; what follows an error is runner cleanup."""
    jobs = {}
    for line in log.splitlines():
        job, _, rest = line.partition("\t")
        text = rest.partition("\t")[2] if rest else job
        jobs.setdefault(job if rest else "", []).append(re.sub(r"^\d{4}-\d\d-\d\dT[\d:.]+Z ", "", text))
    excerpt = []
    for job, lines in jobs.items():
        for index, line in enumerate(lines):
            if "##[error]" in line:
                excerpt += [f"[{job}]"] if job else []
                excerpt += lines[max(0, index - LOG_CONTEXT_LINES):index + 1]
    return excerpt or [line for lines in jobs.values() for line in lines][-LOG_CONTEXT_LINES:]


def failed_log(repository, run_id):
    # Job logs need a signed-in reader, so borrow the GitHub CLI when it is available.
    try:
        log = subprocess.run(
            ["gh", "run", "view", str(run_id), "--repo", repository, "--log-failed"],
            check=True, capture_output=True, text=True, errors="replace", timeout=120,
        ).stdout
    except (OSError, subprocess.SubprocessError):
        return []
    return log_excerpt(log)


def failure_report(repository, runs):
    """Best effort: a detail that cannot be read must not hide the failure itself."""
    lines = []
    for run in runs:
        lines.append(f"Run: {run.get('html_url', run.get('id'))}")
        try:
            lines += job_errors(repository, run)
        except FETCH_FAILURES:
            lines.append("  Job details could not be read from GitHub.")
        excerpt = failed_log(repository, run.get("id"))
        if excerpt:
            lines += ["  From the failed log:", *(f"    {line}" for line in excerpt)]
        else:
            lines.append(f"  For the log: gh run view {run.get('id')} --log-failed")
    return "\n".join(lines)


def wait_for_green_run(repository, commit, channel, sleep=time.sleep, clock=time.monotonic):
    started = clock()
    errors = 0
    while True:
        try:
            state, matching = ci_state(fetch_runs(repository, commit), repository, commit, channel)
            errors = 0
        except FETCH_FAILURES as error:
            errors += 1
            if errors >= MAX_FETCH_ERRORS:
                raise ReleasePreflightError(
                    f"Could not check CI on GitHub, so refusing to tag: {error!r}"
                ) from error
            state = "unreachable"
        waited = clock() - started
        if state == "green":
            print("CI succeeded.", flush=True)
            return
        if state == "failed":
            raise ReleasePreflightError(
                f"{failed_message(matching)}\n{failure_report(repository, matching)}"
            )
        if state == "missing" and waited >= MISSING_RUN_SECONDS:
            raise ReleasePreflightError(missing_message(channel))
        if waited >= WAIT_TIMEOUT_SECONDS:
            raise ReleasePreflightError(f"CI is still running after {int(waited // 60)} minutes; not tagging.")
        print(f"Waiting for CI ({state}, {int(waited // 60)} min elapsed)...", flush=True)
        sleep(POLL_SECONDS)


def create_tag(kind, package_bump=None, beta_bump=False, beta_number=None):
    if kind not in {"auto", "beta"} and (package_bump is not None or beta_bump or beta_number is not None):
        raise ValueError("Beta version controls are only valid for beta releases.")
    git_run("fetch", "origin", "main", "--tags", "--quiet")
    if git_output("status", "--porcelain", "--untracked-files=all"):
        raise ReleasePreflightError("Worktree is dirty; Docker Hub release tags require a clean worktree.")
    branch = git_output("branch", "--show-current")
    if kind == "auto":
        kind = release_kind_for_branch(branch)
    assert_branch_matches_release_kind(branch, kind)
    local = set(git_output("tag", "--list", "dockerhub/v*").splitlines())
    remote = remote_tags()
    version = (
        next_beta_version(local | remote, package_bump, beta_bump, beta_number)
        if kind == "beta"
        else next_version(local | remote, kind)
    )
    tag = validate_target(version)

    if kind == "stable":
        try:
            git_run("merge-base", "--is-ancestor", "HEAD", "origin/main")
        except subprocess.CalledProcessError as error:
            raise ReleasePreflightError("HEAD must be reachable from origin/main.") from error

    assert_target_absent(tag, local, remote)
    commit = git_output("rev-parse", "HEAD")
    print(f"Docker Hub tag: {tag}")
    print(f"Commit:         {commit}")
    repository = github_repository(git_output("remote", "get-url", "origin"))

    if not sys.stdin.isatty():
        raise ReleasePreflightError("Interactive confirmation is required; refusing to create a tag.")
    if input("Create and push this annotated tag once CI succeeds? [y/N] ").strip().lower() not in {"y", "yes"}:
        print("No tag created.")
        return

    wait_for_green_run(repository, commit, kind)
    # Someone else may have released while this waited.
    assert_target_absent(tag, set(git_output("tag", "--list", "dockerhub/v*").splitlines()), remote_tags())

    git_run("tag", "-a", tag, "-m", f"Docker Hub release {version}", commit)
    git_run("push", "origin", tag)
    print(f"Created and pushed {tag}.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("kind", choices=("auto", "stable", "beta"))
    parser.add_argument(
        "--package-bump",
        choices=("major", "minor", "patch"),
        help="Bump the package version for a beta release; beta resets to 1 unless --beta is set.",
    )
    parser.add_argument(
        "--beta-bump",
        action="store_true",
        help="Increment only the beta number; requires the latest release to be beta.",
    )
    parser.add_argument(
        "--beta",
        type=int,
        metavar="N",
        help="Use beta number N with --package-bump.",
    )
    args = parser.parse_args()
    try:
        create_tag(args.kind, args.package_bump, args.beta_bump, args.beta)
    except (ReleasePreflightError, ValueError, subprocess.CalledProcessError) as error:
        print(f"Docker Hub release preflight failed: {error}", file=sys.stderr)
        raise SystemExit(1) from error
    except KeyboardInterrupt:
        print("\nStopped. No tag created.", file=sys.stderr)
        raise SystemExit(130) from None


if __name__ == "__main__":
    main()

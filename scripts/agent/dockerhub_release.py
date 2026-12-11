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
import urllib.request


VERSION_RE = re.compile(
    r"^(?P<major>0|[1-9][0-9]*)\.(?P<minor>0|[1-9][0-9]*)\.(?P<patch>0|[1-9][0-9]*)"
    r"(?:-beta\.(?P<beta>[1-9][0-9]*))?$"
)
TRIGGER_PREFIX = "dockerhub/v"
ORIGIN_RE = re.compile(r"github\.com[:/](?P<repository>[^/]+/[^/]+?)(?:\.git)?/?$")
CANDIDATE_PATH = Path(__file__).resolve().parents[1] / "ci/image-candidate.py"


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


def fetch_runs(repository, commit):
    # Anonymous read of a public repository: no token is needed, stored or printed.
    request = urllib.request.Request(
        f"https://api.github.com/repos/{repository}/actions/workflows/ci.yml/runs"
        f"?head_sha={commit}&event=push&per_page=100",
        headers={"Accept": "application/vnd.github+json", "User-Agent": "release-preflight"},
    )
    with urllib.request.urlopen(request, timeout=30) as response:
        return json.load(response)["workflow_runs"]


def require_green_run(repository, commit, channel):
    try:
        runs = fetch_runs(repository, commit)
    except (OSError, http.client.HTTPException, ValueError, KeyError) as error:
        raise ReleasePreflightError(f"Could not check CI on GitHub, so refusing to tag: {error!r}") from error

    if any(eligible(run, commit, channel, repository) for run in runs):
        return
    # Same identity rules, ignoring the outcome, to say why the commit is not releasable.
    matching = [run for run in runs
                if eligible({**run, "status": "completed", "conclusion": "success"},
                            commit, channel, repository)]
    if not matching:
        raise ReleasePreflightError(
            f"No CI run for this commit on the {channel} channel. Push the branch and wait for CI."
        )
    if any(run.get("status") != "completed" for run in matching):
        raise ReleasePreflightError("CI is still running for this commit. Tag after it succeeds.")
    outcomes = ", ".join(sorted({str(run.get("conclusion")) for run in matching}))
    raise ReleasePreflightError(f"CI did not succeed for this commit ({outcomes}).")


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
    require_green_run(github_repository(git_output("remote", "get-url", "origin")), commit, kind)

    if not sys.stdin.isatty():
        raise ReleasePreflightError("Interactive confirmation is required; refusing to create a tag.")
    if input("Create and push this annotated tag? [y/N] ").strip().lower() not in {"y", "yes"}:
        print("No tag created.")
        return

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


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""Cycle through every WFS dependency project and plan, apply and validate updates.

Follows .agents/core/dependency-upgrades.md:
- same-major updates by default; majors only with --major;
- npm resolution is dry-run before any manifest or lockfile write;
- conflicts are never forced: a blocked package keeps its newest compatible
  release (npm) or its current version, and the constraint is reported;
- every validation check runs independently and is classified.
"""

from __future__ import annotations

import argparse
from dataclasses import dataclass, field
import json
from pathlib import Path
import re
import subprocess
import sys


ROOT = Path(__file__).resolve().parents[2]
PYTHON = ROOT / ".venv" / "bin" / "python"


@dataclass(frozen=True)
class Project:
    name: str
    ecosystem: str  # nuget | npm | pip | dotnet-tool
    target: str  # project file, package directory, requirements file or tool manifest
    manifests: tuple[str, ...]


PROJECTS = (
    Project("api", "nuget", "api/RecipeApi.csproj",
            ("api/RecipeApi.csproj", "api/packages.lock.json")),
    Project(
        "api-tests",
        "nuget",
        "api/src/RecipeApi.Tests/RecipeApi.Tests.csproj",
        ("api/src/RecipeApi.Tests/RecipeApi.Tests.csproj",
         "api/src/RecipeApi.Tests/packages.lock.json"),
    ),
    Project("pwa", "npm", "pwa", ("pwa/package.json", "pwa/package-lock.json")),
    Project("python", "pip", "scripts/requirements.txt", ("scripts/requirements.txt",)),
    Project("tools", "dotnet-tool", ".config/dotnet-tools.json", (".config/dotnet-tools.json",)),
)

KIOTA_PREFIXES = ("@microsoft/kiota-", "microsoft.openapi.kiota")


@dataclass
class Update:
    package: str
    current: str
    target: str
    fallback: str | None = None  # newest same-major release, used when a major is blocked
    status: str = "planned"  # planned | updated | fallback | blocked | ok (check mode)
    note: str = ""

    @property
    def is_major(self) -> bool:
        return major(self.target) != major(self.current)


@dataclass
class ProjectResult:
    project: Project
    updates: list[Update] = field(default_factory=list)
    error: str = ""


# --------------------------------------------------------------------------- versions


def major(version: str) -> int:
    match = re.match(r"\d+", version)
    return int(match.group()) if match else -1


def stable_key(version: str) -> tuple[int, ...] | None:
    """Numeric sort key for a stable release, or None for prereleases/odd strings."""
    parts = version.split(".")
    if not all(part.isdigit() for part in parts):
        return None
    return tuple(int(part) for part in parts)


def pick_stable(versions: list[str], current: str, allow_major: bool) -> str | None:
    """Highest stable release newer than current (same major unless allowed)."""
    current_key = stable_key(current)
    candidates = []
    for version in versions:
        key = stable_key(version)
        if key is None or (current_key is not None and key <= current_key):
            continue
        if not allow_major and major(version) != major(current):
            continue
        candidates.append((key, version))
    return max(candidates)[1] if candidates else None


# --------------------------------------------------------------------------- shell


def run(cmd: list[str], cwd: Path = ROOT) -> subprocess.CompletedProcess[str]:
    return subprocess.run(cmd, cwd=cwd, text=True, capture_output=True, check=False)


def tail(text: str, lines: int = 6) -> str:
    return " | ".join(line.strip() for line in text.strip().splitlines()[-lines:])


def conflict_summary(output: str) -> str:
    """Pull the constraining package/range lines out of an npm ERESOLVE report."""
    keep = [
        line.strip()
        for line in output.splitlines()
        if re.search(r"Could not resolve|Found:|peer |Conflicting|NU1\d{3}", line)
    ]
    return " | ".join(dict.fromkeys(keep[:6])) or tail(output)


# --------------------------------------------------------------------------- nuget


def parse_nuget_outdated(payload: str) -> dict[str, tuple[str, str]]:
    data = json.loads(payload)
    found: dict[str, tuple[str, str]] = {}
    for project in data.get("projects", []):
        for framework in project.get("frameworks", []):
            for package in framework.get("topLevelPackages", []):
                latest = package.get("latestVersion", "")
                if latest[:1].isdigit():
                    found[package["id"]] = (package["requestedVersion"], latest)
    return found


def plan_nuget(project: Project, allow_major: bool) -> list[Update]:
    base = ["dotnet", "package", "list", "--project", project.target, "--outdated", "--format", "json"]
    if not allow_major:
        base.append("--highest-minor")
    stable = run(base)
    if stable.returncode:
        raise RuntimeError(tail(stable.stdout + stable.stderr))
    updates = {
        package: Update(package, current, latest)
        for package, (current, latest) in parse_nuget_outdated(stable.stdout).items()
    }
    # Prereleases only for packages already on a prerelease (e.g. rc.3 -> rc.4).
    pre = run([*base, "--include-prerelease"])
    if pre.returncode == 0:
        for package, (current, latest) in parse_nuget_outdated(pre.stdout).items():
            if "-" in current and package not in updates:
                updates[package] = Update(package, current, latest)
    return sorted(updates.values(), key=lambda update: update.package.lower())


def apply_nuget(project: Project, updates: list[Update]) -> None:
    path = ROOT / project.target

    def attempt(batch: list[Update]) -> subprocess.CompletedProcess[str]:
        snapshot = path.read_text()
        result = run([
            "dotnet", "package", "update", "--project", project.target,
            *(f"{update.package}@{update.target}" for update in batch),
        ])
        if result.returncode:
            path.write_text(snapshot)
        return result

    apply_with_passes(updates, attempt)


# --------------------------------------------------------------------------- npm


def plan_npm(project: Project, allow_major: bool) -> list[Update]:
    cwd = ROOT / project.target
    if not (cwd / "node_modules").exists():
        raise RuntimeError("node_modules missing; run 'task init' first")
    result = run(["npm", "outdated", "--json"], cwd=cwd)  # exits 1 when anything is outdated
    data = json.loads(result.stdout or "{}")
    updates = []
    for package, info in sorted(data.items()):
        current, wanted, latest = info.get("current"), info.get("wanted"), info.get("latest")
        if not current:
            continue
        target = latest if allow_major and latest else wanted
        if not target or target == current:
            continue
        fallback = wanted if target != wanted and wanted != current else None
        updates.append(Update(package, current, target, fallback=fallback))
    return updates


def npm_install(cwd: Path, batch: list[Update], dry_run: bool) -> subprocess.CompletedProcess[str]:
    cmd = ["npm", "install", "--no-audit", "--no-fund"]
    if dry_run:
        cmd.append("--dry-run")
    return run([*cmd, *(f"{update.package}@{update.target}" for update in batch)], cwd=cwd)


def resolve_npm(project: Project, updates: list[Update]) -> list[Update]:
    """Dry-run resolution; demote blocked majors to their fallback. Returns accepted set."""
    cwd = ROOT / project.target
    accepted = list(updates)
    if npm_install(cwd, accepted, dry_run=True).returncode == 0:
        return accepted
    accepted = []
    for update in updates:
        result = npm_install(cwd, [*accepted, update], dry_run=True)
        if result.returncode == 0:
            accepted.append(update)
            continue
        reason = conflict_summary(result.stdout + result.stderr)
        if update.fallback:
            blocked_target = update.target
            update.target, update.fallback = update.fallback, None
            if npm_install(cwd, [*accepted, update], dry_run=True).returncode == 0:
                update.status = "fallback"
                update.note = f"{blocked_target} blocked: {reason}"
                accepted.append(update)
                continue
        update.status = "blocked"
        update.note = reason
    return accepted


def apply_npm(project: Project, updates: list[Update]) -> None:
    accepted = resolve_npm(project, updates)
    if not accepted:
        return
    cwd = ROOT / project.target
    result = npm_install(cwd, accepted, dry_run=False)
    if result.returncode == 0:
        # In-place installs can leave hoisted packages missing (e.g. eslint's acorn);
        # reinstall from the new lockfile so node_modules matches it exactly.
        result = run(["npm", "ci", "--no-audit", "--no-fund"], cwd=cwd)
    for update in accepted:
        if result.returncode:
            update.status, update.note = "blocked", tail(result.stdout + result.stderr)
        elif update.status == "planned":
            update.status = "updated"


# --------------------------------------------------------------------------- pip


REQUIREMENT = re.compile(r"^(?P<name>[A-Za-z0-9_.\-]+)==(?P<version>[^\s;#]+)")


def parse_index_versions(output: str) -> list[str]:
    for line in output.splitlines():
        if line.startswith("Available versions:"):
            return [version.strip() for version in line.split(":", 1)[1].split(",")]
    return []


def plan_pip(project: Project, allow_major: bool) -> list[Update]:
    updates = []
    for line in (ROOT / project.target).read_text().splitlines():
        match = REQUIREMENT.match(line.strip())
        if not match:
            continue
        result = run([str(PYTHON), "-m", "pip", "index", "versions", match["name"],
                      "--disable-pip-version-check"])
        if result.returncode:
            raise RuntimeError(tail(result.stdout + result.stderr))
        target = pick_stable(parse_index_versions(result.stdout), match["version"], allow_major)
        if target:
            updates.append(Update(match["name"], match["version"], target))
    return updates


def rewrite_requirements(text: str, updates: list[Update]) -> str:
    pins = {update.package.lower(): update.target for update in updates}

    def replace(line: str) -> str:
        match = REQUIREMENT.match(line.strip())
        if not match or match["name"].lower() not in pins:
            return line
        return line.replace(f"=={match['version']}", f"=={pins[match['name'].lower()]}", 1)

    return "\n".join(replace(line) for line in text.split("\n"))


def apply_pip(project: Project, updates: list[Update]) -> None:
    path = ROOT / project.target

    def attempt(batch: list[Update]) -> subprocess.CompletedProcess[str]:
        snapshot = path.read_text()
        path.write_text(rewrite_requirements(snapshot, batch))
        result = run([str(PYTHON), "-m", "pip", "install", "--disable-pip-version-check",
                      "-r", str(path)])
        if result.returncode:
            path.write_text(snapshot)
        return result

    apply_with_passes(updates, attempt)


# --------------------------------------------------------------------------- dotnet tools


def plan_tools(project: Project, allow_major: bool) -> list[Update]:
    manifest = json.loads((ROOT / project.target).read_text())
    updates = []
    for tool, info in sorted(manifest.get("tools", {}).items()):
        result = run(["dotnet", "package", "search", tool, "--exact-match", "--format", "json"])
        if result.returncode:
            raise RuntimeError(tail(result.stdout + result.stderr))
        versions = [
            package["version"]
            for source in json.loads(result.stdout).get("searchResult", [])
            for package in source.get("packages", [])
        ]
        target = pick_stable(versions, info["version"], allow_major)
        if target:
            updates.append(Update(tool, info["version"], target))
    return updates


def apply_tools(project: Project, updates: list[Update]) -> None:
    path = ROOT / project.target
    for update in updates:
        snapshot = path.read_text()
        result = run(["dotnet", "tool", "update", update.package, "--local",
                      "--version", update.target])
        if result.returncode:
            path.write_text(snapshot)
            update.status, update.note = "blocked", tail(result.stdout + result.stderr)
        else:
            update.status = "updated"


# --------------------------------------------------------------------------- orchestration


def apply_with_passes(updates: list[Update], attempt) -> None:
    """Try the whole batch; on failure retry one by one until no progress (handles ordering)."""
    if attempt(updates).returncode == 0:
        for update in updates:
            update.status = "updated"
        return
    pending, reasons = list(updates), {}
    progress = True
    while pending and progress:
        progress = False
        for update in list(pending):
            result = attempt([update])
            if result.returncode == 0:
                update.status = "updated"
                pending.remove(update)
                progress = True
            else:
                reasons[update.package] = conflict_summary(result.stdout + result.stderr)
    for update in pending:
        update.status, update.note = "blocked", reasons.get(update.package, "")


PLANNERS = {"nuget": plan_nuget, "npm": plan_npm, "pip": plan_pip, "dotnet-tool": plan_tools}
APPLIERS = {"nuget": apply_nuget, "npm": apply_npm, "pip": apply_pip, "dotnet-tool": apply_tools}


def select_projects(only: str | None) -> list[Project]:
    if not only:
        return list(PROJECTS)
    names = {name.strip() for name in only.split(",") if name.strip()}
    unknown = names - {project.name for project in PROJECTS}
    if unknown:
        raise SystemExit(f"Unknown project(s): {', '.join(sorted(unknown))}. "
                         f"Known: {', '.join(project.name for project in PROJECTS)}")
    return [project for project in PROJECTS if project.name in names]


def dirty_manifests(projects: list[Project]) -> list[str]:
    paths = [path for project in projects for path in project.manifests]
    result = run(["git", "status", "--porcelain", "--", *paths])
    return [line[3:] for line in result.stdout.splitlines()]


def validation_checks(results: list[ProjectResult]) -> list[str]:
    changed = [
        (result.project, update)
        for result in results
        for update in result.updates
        if update.status in ("updated", "fallback")
    ]
    ecosystems = {project.ecosystem for project, _ in changed}
    checks: list[str] = []
    if ecosystems & {"nuget", "dotnet-tool"}:
        checks += ["lint:api", "test:api"]
    if "npm" in ecosystems:
        checks += ["format:check:pwa", "lint:pwa", "typecheck", "test:unit"]
    if any(update.package.lower().startswith(KIOTA_PREFIXES) for _, update in changed):
        checks.append("gen:client:check")
    if "pip" in ecosystems:
        checks.append("test:agent")
    return checks


def run_checks(checks: list[str], baseline: dict[str, bool]) -> dict[str, str]:
    outcomes = {}
    for check in checks:  # independent: one failure never skips the next
        print(f"  → task {check}", flush=True)
        passed = subprocess.run(["task", check], cwd=ROOT, check=False).returncode == 0
        if passed:
            outcomes[check] = "passed"
        elif baseline.get(check) is False:
            outcomes[check] = "failed (also failed at baseline)"
        else:
            outcomes[check] = "failed"
    return outcomes


def print_report(results: list[ProjectResult], outcomes: dict[str, str] | None) -> None:
    print("\nDependency report")
    print("=================")
    for result in results:
        project = result.project
        print(f"\n[{project.name}] {project.ecosystem} · {project.target}")
        if result.error:
            print(f"  ! not-run: {result.error}")
            continue
        if not result.updates:
            print("  up to date")
        for update in result.updates:
            flag = " (major)" if update.is_major else ""
            print(f"  {update.status:<8} {update.package}: {update.current} → {update.target}{flag}")
            if update.note:
                print(f"           {update.note}")
    if outcomes is not None:
        print("\nValidation")
        print("==========")
        if not outcomes:
            print("  not-applicable: nothing changed")
        for check, outcome in outcomes.items():
            print(f"  {outcome:<34} task {check}")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("mode", choices=("check", "update"))
    parser.add_argument("--only", help="Comma-separated projects: " +
                        ", ".join(project.name for project in PROJECTS))
    parser.add_argument("--major", action="store_true", help="Allow major-version updates")
    parser.add_argument("--no-validate", action="store_true", help="Skip validation checks")
    parser.add_argument("--allow-dirty", action="store_true",
                        help="Proceed when manifests already have uncommitted changes")
    args = parser.parse_args(argv)

    projects = select_projects(args.only)
    if args.mode == "update" and not args.allow_dirty:
        dirty = dirty_manifests(projects)
        if dirty:
            print("Manifests already have uncommitted changes; commit/stash them or pass "
                  "--allow-dirty:\n  " + "\n  ".join(dirty))
            return 2

    results = []
    for project in projects:
        print(f"Checking {project.name} ({project.ecosystem})…", flush=True)
        result = ProjectResult(project)
        try:
            result.updates = PLANNERS[project.ecosystem](project, args.major)
        except (RuntimeError, OSError, json.JSONDecodeError) as error:
            result.error = str(error)
        results.append(result)

    if args.mode == "check":
        for result in results:
            if result.project.ecosystem == "npm" and result.updates:
                resolve_npm(result.project, result.updates)  # dry run only
            for update in result.updates:
                if update.status == "planned":
                    update.status = "ok"
        print_report(results, None)
        return 0

    planned_checks = validation_checks(
        [ProjectResult(r.project, [Update(u.package, u.current, u.target, status="updated")
                                   for u in r.updates]) for r in results]
    )
    formatter_checks = [check for check in planned_checks if check in ("lint:api", "format:check:pwa")]
    baseline = {}
    if formatter_checks and not args.no_validate:
        print("Recording formatter baseline…", flush=True)
        for check in formatter_checks:
            baseline[check] = run(["task", check]).returncode == 0

    for result in results:
        if result.updates and not result.error:
            print(f"Updating {result.project.name}…", flush=True)
            APPLIERS[result.project.ecosystem](result.project, result.updates)

    outcomes = None
    if not args.no_validate:
        print("Validating…", flush=True)
        outcomes = run_checks(validation_checks(results), baseline)
    print_report(results, outcomes)
    if args.no_validate:
        print("\nValidation: not-run (--no-validate)")
    failed = outcomes and any(outcome.startswith("failed") for outcome in outcomes.values())
    return 1 if failed or any(result.error for result in results) else 0


if __name__ == "__main__":
    sys.exit(main())

#!/usr/bin/env python3
"""Explainable, cache-aware selection of impacted Playwright tests."""

from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import platform
import shutil
from typing import NamedTuple

import argparse


ROOT = Path(__file__).resolve().parents[2]
E2E_DIR = ROOT / "pwa" / "e2e"
CACHE_PATH = ROOT / ".task" / "agent-test-impact" / "last-success.json"
SMOKE_CACHE_PATH = ROOT / ".task" / "agent-test-impact" / "last-smoke-success.json"
SMOKE_SPECS = (
    "auth-flow.spec.ts",
    "capture-flow.spec.ts",
    "grocery.spec.ts",
    "home-recipe.spec.ts",
    "onboarding.spec.ts",
    "planner.spec.ts",
    "recipes.spec.ts",
)
CACHE_CONTEXT_FILES = (
    "scripts/agent/test_ops.py",
    "Taskfile.yml",
    "pwa/playwright.config.ts",
    "pwa/package.json",
    "pwa/package-lock.json",
)
VOLATILE_GENERATED_PATHS = {"pwa/next-env.d.ts"}
# Test runners write result and transform caches beneath installed dependencies.
# They are execution output, not installed dependency input, so including them
# would make a successful verification invalidate its own content identity.
RUNTIME_CACHE_DIRECTORIES = {".vite", ".cache", ".vitest-cache"}


class ImpactPlan(NamedTuple):
    tests: tuple[str, ...]
    reasons: tuple[str, ...]
    run_all: bool = False


def git_lines(*args: str) -> list[str]:
    output = subprocess.check_output(["git", *args], cwd=ROOT)
    return output.decode("utf-8").split("\0") if b"\0" in output else output.decode("utf-8").splitlines()


def get_changed_files() -> list[str]:
    changed = [
        *git_lines("diff", "--name-only", "--cached", "-z"),
        *git_lines("diff", "--name-only", "-z"),
        *git_lines("ls-files", "--others", "--exclude-standard", "-z"),
    ]
    return sorted(set(filter(None, changed)) - VOLATILE_GENERATED_PATHS)


def matching_specs(prefix: str) -> set[str]:
    return {
        str(test_file)
        for test_file in E2E_DIR.glob(f"{prefix}*.spec.ts")
    }


def build_impact_plan(changed_files: list[str]) -> ImpactPlan:
    impacted: set[str] = set()
    reasons: list[str] = []

    pwa_files = [file for file in changed_files if file.startswith("pwa/")]
    if pwa_files:
        selector = ROOT / "scripts/ci/select-e2e.cjs"
        result = subprocess.run(
            [shutil.which("node") or "node", str(selector), "--files"],
            input="\n".join(pwa_files), text=True, capture_output=True, cwd=ROOT,
        )
        if result.returncode:
            raise RuntimeError(f"Capability selection failed: {result.stderr.strip()}")
        selected = json.loads(result.stdout)
        impacted.update(str(E2E_DIR / name) for name in selected["files"])
        reasons.append(", ".join(pwa_files) + ": PWA capability inventory: " + ", ".join(selected["suites"]))
        if any(file.startswith("pwa/src/lib/api/generated/") for file in pwa_files):
            reasons.append("shared generated client retains the complete mocked capability inventory")

    for file in changed_files:
        if file.startswith("pwa/"):
            continue
        if file == "Taskfile.yml" or file == "specs/openapi.yaml" or file.startswith("specs/openapi/"):
            reasons.append(f"{file}: shared contract or test infrastructure requires all E2E")
            return ImpactPlan((str(E2E_DIR),), tuple(reasons), True)

        before = len(reasons)
        if "Controllers" in file:
            controller_name = Path(file).name.replace("Controller.cs", "").lower()
            if controller_name == "recipe":
                mapped = matching_specs("recipes") | matching_specs("home-recipe")
            else:
                mapped = matching_specs(controller_name)
            impacted.update(mapped)
            if mapped:
                reasons.append(f"{file}: controller maps to {len(mapped)} feature E2E file(s)")
        if len(reasons) == before and not non_application_path(file):
            reasons.append(f"{file}: unknown/unmapped impact requires all E2E")
            return ImpactPlan((str(E2E_DIR),), tuple(reasons), True)

    return ImpactPlan(tuple(sorted(impacted)), tuple(reasons),
                      bool(pwa_files and selected["fullInventory"]))


def openspec_path_class(path: str) -> str | None:
    """Recognize planning inputs without exempting arbitrary code or contracts."""
    if path in {'openspec/config.yaml', '.agents/skills/.openspec-target'}:
        return 'harness'
    parts = Path(path).parts
    if len(parts) >= 4 and parts[:2] == ('openspec', 'schemas'):
        if (len(parts) == 4 and parts[-1] == 'schema.yaml') or (
                len(parts) >= 5 and parts[3] == 'templates' and path.endswith('.md')):
            return 'harness'
    if path.startswith(('openspec/specs/', 'openspec/changes/')):
        if path.endswith(('.md', '/.gitkeep')):
            return 'documentation'
        if path.startswith('openspec/changes/') and path.endswith('/.openspec.yaml'):
            return 'documentation'
    return None


def documentation_artifact(path: str) -> bool:
    """Recorded metadata and patch evidence under docs are not runtime inputs."""
    return path.startswith('docs/') and (
        path.endswith(('.json', '.yaml', '.yml', '.patch')) or Path(path).name == '.config.kiro')


def non_application_path(path: str) -> bool:
    if path.endswith('.sql') or path == 'specs/openapi.yaml' or path.startswith('specs/openapi/'):
        return False
    if openspec_path_class(path) is not None or documentation_artifact(path):
        return True
    return (path.endswith(".md") and not path.startswith(("pwa/", "api/"))) or (
        path.startswith((".agents/", "scripts/agent/"))
        and path.endswith(('.md', '.py', '.json', '.yaml', '.yml', '.patch'))
    )


def add_file_to_digest(digest, root: Path, relative_path: str) -> None:
    path = root / relative_path
    digest.update(json.dumps(relative_path).encode() + b"\0")
    if path.is_symlink():
        digest.update(b"link:" + os.readlink(path).encode())
    if path.is_file():
        digest.update(str(path.stat().st_mode).encode() + b"\0")
        with path.open("rb") as source:
            while chunk := source.read(1024 * 1024):
                digest.update(chunk)
    else:
        digest.update(b"<missing>")
    digest.update(b"\0")


def content_paths(root: Path) -> list[str]:
    if (root / ".git").exists():
        output = subprocess.check_output(
            ["git", "ls-files", "-co", "--exclude-standard", "-z"], cwd=root
        )
        return sorted(set(output.decode().split("\0")) - {""} - VOLATILE_GENERATED_PATHS)
    return sorted(str(p.relative_to(root)) for p in root.rglob("*")
                  if p.is_file() and ".task" not in p.parts and "__pycache__" not in p.parts
                  and str(p.relative_to(root)) not in VOLATILE_GENERATED_PATHS)


def runtime_identity() -> str:
    # Hash actual installed inputs, not just lockfile intent. No raw environment
    # values (which may contain credentials) are persisted or printed.
    digest = hashlib.sha256(json.dumps(dict(os.environ), sort_keys=True).encode())
    digest.update((sys.version + platform.platform()).encode())
    for tool in (sys.executable, shutil.which("node"), shutil.which("task"), shutil.which("dotnet")):
        if tool:
            add_file_to_digest(digest, Path("/"), tool)
    roots = [ROOT / "pwa/node_modules", Path(os.environ.get("PLAYWRIGHT_BROWSERS_PATH",
             str(Path.home() / ("Library/Caches/ms-playwright" if sys.platform == "darwin"
                                else ".cache/ms-playwright"))))]
    for root in roots:
        digest.update(str(root).encode())
        for path in sorted(root.rglob("*")) if root.exists() else []:
            if path.is_file() and not RUNTIME_CACHE_DIRECTORIES.intersection(path.relative_to(root).parts):
                add_file_to_digest(digest, root, str(path.relative_to(root)))
    # Framework dotenv inputs are ignored by Git but still affect tests.
    for directory in (ROOT, ROOT / "pwa", ROOT / "api"):
        for path in sorted(directory.glob(".env*")):
            if path.is_file():
                add_file_to_digest(digest, directory, path.name)
    return digest.hexdigest()


def build_impact_digest(root: Path, changed_files: list[str], tests: list[str], *, runtime_digest=None) -> str:
    digest = hashlib.sha256((runtime_identity() if runtime_digest is None else runtime_digest).encode())
    # Include unchanged sources and test helpers: a changed-file-only digest can
    # reuse evidence after switching branches or editing an unselected dependency.
    # Next rewrites this generated declaration when switching dev/build mode.
    # It is excluded from Git change discovery and from content identity.
    paths = (set(content_paths(root)) | set(changed_files) | set(CACHE_CONTEXT_FILES)) - VOLATILE_GENERATED_PATHS
    for relative_path in sorted(paths):
        add_file_to_digest(digest, root, relative_path)
    for test in sorted(tests):
        digest.update(test.encode() + b"\0")
    return digest.hexdigest()


def write_success_cache(cache_path: Path, digest: str, tests: list[str]) -> None:
    cache_path.parent.mkdir(parents=True, exist_ok=True)
    cache_path.write_text(json.dumps({"digest": digest, "tests": sorted(tests)}, indent=2) + "\n")


def has_success_cache(cache_path: Path, digest: str, tests: list[str]) -> bool:
    try:
        cached = json.loads(cache_path.read_text())
    except (FileNotFoundError, json.JSONDecodeError):
        return False
    return cached == {"digest": digest, "tests": sorted(tests)}


def build_smoke_plan(e2e_dir: Path | None = None) -> ImpactPlan:
    target_dir = E2E_DIR if e2e_dir is None else e2e_dir
    missing = [name for name in SMOKE_SPECS if not (target_dir / name).is_file()]
    if missing:
        raise FileNotFoundError(f"Missing smoke E2E spec(s): {', '.join(missing)}")
    tests = tuple(sorted(str(target_dir / name) for name in SMOKE_SPECS))
    return ImpactPlan(
        tests,
        (f"--smoke tier selected ({len(tests)} core mocked E2E specs)",),
        False,
    )


def run_impacted(
    run_all: bool = False,
    changed_files: list[str] | None = None,
    run_smoke: bool = False,
) -> None:
    if run_all and run_smoke:
        raise ValueError("--all and --smoke are mutually exclusive")
    changed_files = get_changed_files() if changed_files is None else changed_files
    if run_all:
        plan = ImpactPlan((str(E2E_DIR),), ("--all explicitly requested",), True)
    elif run_smoke:
        plan = build_smoke_plan()
    else:
        plan = build_impact_plan(changed_files)

    print("🎯 Identifying impacted tests...")
    for reason in plan.reasons:
        print(f"  • {reason}")

    if not plan.tests:
        print("not-applicable: E2E for recognized non-application changes; no application completion claim.")
        return

    tests = list(plan.tests)
    active_cache_path = SMOKE_CACHE_PATH if run_smoke else CACHE_PATH
    digest = build_impact_digest(ROOT, changed_files, tests)
    cache_enabled = (not os.environ.get("CI") and os.environ.get("WFS_DISABLE_TEST_CACHE") != "1"
                     and os.environ.get("WFS_ISOLATED_RUNNER") == "1"
                     and not os.environ.get("BASE_URL"))
    if cache_enabled and has_success_cache(active_cache_path, digest, tests):
        print(f"✅ Reusing successful impact result for unchanged digest {digest[:12]}.")
        return

    print("🚀 Running impacted tests...")
    for test in tests:
        print(f"  - {os.path.relpath(test, ROOT)}")

    from finish import run_command
    active_cache_path.unlink(missing_ok=True)
    # Local installed CLI avoids npx downloading a different candidate at run time.
    command = [shutil.which("node") or "node", str(ROOT / "pwa/node_modules/playwright/cli.js"),
               "test", *tests]
    status, detail = run_command(command, timeout=900, cwd=ROOT / "pwa")
    if status != 'passed':
        print(f"{status}: impact tests: {detail}")
        raise SystemExit(2 if status == 'blocked' else 1)

    post_test_digest = build_impact_digest(ROOT, changed_files, tests)
    if post_test_digest != digest:
        active_cache_path.unlink(missing_ok=True)
        print("failed: content/config/runtime mutated during tests; success discarded.")
        raise SystemExit(1)
    if cache_enabled:
        write_success_cache(active_cache_path, digest, tests)
        print(f"💾 Cached actual tested identity {digest[:12]}.")
    print("✅ Tests passed!")


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--impact', action='store_true')
    mode.add_argument('--all', action='store_true')
    mode.add_argument('--smoke', action='store_true')
    parser.add_argument('--files', nargs='*', default=None)
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> None:
    args = parse_args(argv)
    run_impacted(run_all=args.all, changed_files=args.files, run_smoke=args.smoke)


if __name__ == "__main__":
    main()

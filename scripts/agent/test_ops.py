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
import contextlib
import re
import signal
import socket
import time

from taskfile_loader import taskfile_paths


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


CONTROLLER_SPEC_PREFIXES: dict[str, tuple[str, ...]] = {
    "recipe": ("recipes", "recipe-", "home-recipe"),
    "recipeimport": ("recipe-import-reporting", "recipes"),
    "recipeingestion": ("capture", "url-capture", "pdf-capture", "structured-package"),
    "recipemedia": ("recipe-original-viewer", "recipe-hero-actions", "recipe-detail-layout"),
    "recipesearch": ("search-hardening", "search-invalidation-recovery", "recipes"),
    "hosting": ("hosting",),
    "schedule": ("planner", "supper-servings", "prepared-supper", "tomorrow-push"),
    "supperservings": ("supper-servings", "planner-portions"),
    "groceryextras": ("grocery",),
    "captures": ("capture", "url-capture"),
    "pdfcapture": ("pdf-capture", "capture"),
    "discovery": ("discovery",),
    "goto": ("goto-layout", "home-goto"),
    "settings": ("settings", "aisle-order"),
    "foods": ("settings", "grocery"),
    "ingredients": ("grocery", "settings"),
    "family": ("member-creation", "onboarding", "identity-persistence"),
    "management": ("demo-management-access", "demo-reset"),
    "bootstrap": ("onboarding", "auth-flow", "welcome-demo"),
    "featureflags": ("demo-mode", "settings"),
    "recovery": ("online-recovery", "recipe-recovery"),
    "stream": ("grocery", "planner", "home-race"),
    "workflow": ("capture-activity-recovery", "recipe-import-reporting"),
}
NON_E2E_CONTROLLERS = frozenset({"health"})
CS_DECL_RE = re.compile(r"\b(?:class|interface|record|struct|enum)\s+(\w+)")
DI_REGISTRATION_LINE_RE = re.compile(r"\bServices\.Add(?:Scoped|Singleton|Transient|HostedService|Options|HttpClient)\b")


def matching_specs(prefix: str, *, exclude_live: bool = False) -> set[str]:
    return {
        str(test_file)
        for test_file in E2E_DIR.glob(f"{prefix}*.spec.ts")
        if not (exclude_live and test_file.name.endswith("-live.spec.ts"))
    }


def controller_mapped_specs(controller_stem: str) -> set[str]:
    prefixes = CONTROLLER_SPEC_PREFIXES.get(controller_stem)
    if prefixes:
        out: set[str] = set()
        for pref in prefixes:
            out.update(matching_specs(pref, exclude_live=True))
        return out
    return matching_specs(controller_stem, exclude_live=True)


def _is_traceable_backend_file(rel_file: str) -> bool:
    if rel_file.startswith("api/src/RecipeApi/Services/") and rel_file.endswith(".cs"):
        return True
    if rel_file.startswith("api/src/RecipeApi/Data/Configurations/") and rel_file.endswith(".cs"):
        return True
    return (
        rel_file.startswith("api/src/RecipeApi/Infrastructure/DependencyInjection/")
        and rel_file.endswith("ServiceCollectionExtensions.cs")
    )


def trace_backend_service_specs(rel_file: str, root: Path | None = None) -> tuple[set[str], list[str]] | None:
    """Conservatively trace an API service, configuration, or DI extension file to owning controller E2E specs."""
    repo_root = ROOT if root is None else root
    api_dir = repo_root / "api/src/RecipeApi"
    target = repo_root / rel_file
    if not _is_traceable_backend_file(rel_file) or not target.is_file():
        return None

    cs_texts: dict[str, str] = {}
    type_to_files: dict[str, set[str]] = {}
    file_to_types: dict[str, set[str]] = {}
    for path in sorted(api_dir.rglob("*.cs")):
        rel = path.relative_to(repo_root).as_posix()
        if rel.startswith("api/src/RecipeApi/Migrations/"):
            continue
        try:
            text = path.read_text(encoding="utf-8")
        except (OSError, UnicodeDecodeError):
            return None
        cs_texts[rel] = text
        declared = set(CS_DECL_RE.findall(text))
        file_to_types[rel] = declared
        for tname in declared:
            type_to_files.setdefault(tname, set()).add(rel)

    # Expand seed to all sibling partial files declaring the same type(s)
    seed_types = set(file_to_types.get(rel_file, set()))
    target_text = cs_texts.get(rel_file, "")
    if rel_file.startswith("api/src/RecipeApi/Data/Configurations/"):
        seed_types.update(re.findall(r"\bIEntityTypeConfiguration<(\w+)>", target_text))
    elif rel_file.startswith("api/src/RecipeApi/Infrastructure/DependencyInjection/") and rel_file.endswith("ServiceCollectionExtensions.cs"):
        if re.search(r"\b(?:AddHostedService|IWorkflowProcessor|IMiddleware)\b", target_text):
            return None
        for reg_args in re.findall(r"\bAdd(?:Scoped|Singleton|Transient)<([^>]+)>", target_text):
            for part in reg_args.split(","):
                tname = part.strip()
                if re.fullmatch(r"\w+", tname):
                    seed_types.add(tname)
    if not seed_types:
        return None

    visited_files = {rel_file}
    for tname in seed_types:
        visited_files.update(type_to_files.get(tname, set()))
    queue = list(visited_files)
    controllers_reached: set[str] = set()

    while queue:
        cur = queue.pop(0)
        cur_text = cs_texts.get(cur, "")
        if re.search(r":\s*(?:BackgroundService|IWorkflowProcessor|IMiddleware)\b", cur_text):
            return None
        if re.search(r"\bAddHostedService\b", cur_text):
            return None
        if cur.startswith("api/src/RecipeApi/Middleware/"):
            return None
        if cur == "api/src/RecipeApi/Program.cs":
            # Non-DI usage in Program.cs (startup migration/seeder/middleware) affects the whole app
            non_di = "\n".join(
                line for line in cur_text.splitlines() if not DI_REGISTRATION_LINE_RE.search(line)
            )
            if any(re.search(rf"\b{re.escape(t)}\b", non_di) for t in file_to_types.get(rel_file, set())):
                return None
            continue
        if cur.startswith("api/src/RecipeApi/Controllers/") and cur.endswith("Controller.cs"):
            stem = Path(cur).name.removesuffix("Controller.cs").lower()
            if stem in NON_E2E_CONTROLLERS:
                continue
            mapped = controller_mapped_specs(stem)
            if not mapped:
                return None
            controllers_reached.add(Path(cur).name)
            continue

        cur_types = seed_types if cur == rel_file else file_to_types.get(cur, set())
        if not cur_types:
            continue
        pattern = re.compile(r"\b(?:" + "|".join(re.escape(t) for t in sorted(cur_types)) + r")\b")
        for other_rel, other_text in cs_texts.items():
            if other_rel in visited_files:
                continue
            if other_rel == "api/src/RecipeApi/Program.cs":
                non_di = "\n".join(
                    line for line in other_text.splitlines() if not DI_REGISTRATION_LINE_RE.search(line)
                )
                if pattern.search(non_di):
                    return None
                continue
            if pattern.search(other_text):
                visited_files.add(other_rel)
                queue.append(other_rel)

    if not controllers_reached:
        return None
    specs: set[str] = set()
    for ctrl_file in controllers_reached:
        specs.update(controller_mapped_specs(ctrl_file.removesuffix("Controller.cs").lower()))
    return (specs, sorted(controllers_reached)) if specs else None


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
        if file == "Taskfile.yml" or file.startswith("tasks/") or file == "specs/openapi.yaml" or file.startswith("specs/openapi/"):
            reasons.append(f"{file}: shared contract or test infrastructure requires all E2E")
            return ImpactPlan((str(E2E_DIR),), tuple(reasons), True)

        before = len(reasons)
        if file.startswith("api/src/RecipeApi.Tests/"):
            reasons.append(f"{file}: backend test file does not require Playwright E2E")
        elif "Controllers" in file:
            controller_name = Path(file).name.replace("Controller.cs", "").lower()
            if controller_name in NON_E2E_CONTROLLERS:
                reasons.append(f"{file}: non-UI controller does not require Playwright E2E")
                continue
            mapped = controller_mapped_specs(controller_name)
            impacted.update(mapped)
            if mapped:
                reasons.append(f"{file}: controller maps to {len(mapped)} feature E2E file(s)")
        elif _is_traceable_backend_file(file):
            traced = trace_backend_service_specs(file)
            if traced is not None:
                mapped, ctrls = traced
                impacted.update(mapped)
                reasons.append(
                    f"{file}: reverse-traces to {', '.join(ctrls)} ({len(mapped)} feature E2E file(s))"
                )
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
    if path.startswith("scripts/design/") and path.endswith((".py", ".json", ".cjs", ".md")):
        return True
    if path.startswith("docs/design/") and path.endswith(".svg"):
        return True
    return (path.endswith(".md") and not path.startswith(("pwa/", "api/"))) or (
        path.startswith((".agents/", ".kiro/", ".claude/", "scripts/agent/"))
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
    # Hash actual installed inputs and test-relevant env vars (ignoring transient
    # shell state like SHLVL/PWD/TERM_SESSION_ID). No raw values are persisted.
    relevant_env = {
        k: v for k, v in os.environ.items()
        if k in {"CI", "BASE_URL", "NODE_ENV", "PATH", "HOME"}
        or k.startswith(("WFS_", "NEXT_PUBLIC_", "ASPNETCORE_", "DOTNET_", "PLAYWRIGHT_"))
    }
    digest = hashlib.sha256(json.dumps(relevant_env, sort_keys=True).encode())
    digest.update((sys.version + platform.platform()).encode())
    for tool in (sys.executable, shutil.which("node"), shutil.which("task"), shutil.which("dotnet")):
        if tool:
            add_file_to_digest(digest, Path("/"), tool)
    roots = [ROOT / "pwa/node_modules", Path(os.environ.get("PLAYWRIGHT_BROWSERS_PATH",
             str(Path.home() / ("Library/Caches/ms-playwright" if sys.platform == "darwin"
                                else ".cache/ms-playwright"))))]
    for root in roots:
        digest.update(str(root).encode())
        if not root.exists():
            continue
        collected: list[Path] = []
        for dirpath, dirnames, filenames in os.walk(root):
            dirnames[:] = sorted(d for d in dirnames if d not in RUNTIME_CACHE_DIRECTORIES)
            for filename in sorted(filenames):
                collected.append(Path(dirpath) / filename)
        for path in sorted(collected):
            rel = str(path.relative_to(root))
            if path.is_symlink():
                add_file_to_digest(digest, root, rel)
                continue
            try:
                st = path.stat()
            except OSError:
                add_file_to_digest(digest, root, rel)
                continue
            if st.st_size <= 65536:
                add_file_to_digest(digest, root, rel)
            else:
                digest.update(json.dumps(rel).encode() + b"\0")
                digest.update(f"{st.st_mode}:{st.st_size}:{st.st_mtime_ns}".encode() + b"\0")
    # Framework dotenv inputs are ignored by Git but still affect tests.
    for directory in (ROOT, ROOT / "pwa", ROOT / "api"):
        for path in sorted(directory.glob(".env*")):
            if path.is_file():
                add_file_to_digest(digest, directory, path.name)
    return digest.hexdigest()


def build_impact_digest(
    root: Path,
    changed_files: list[str],
    tests: list[str],
    *,
    runtime_digest: str | None = None,
    excluded_paths: set[str] | frozenset[str] = frozenset(),
) -> str:
    digest = hashlib.sha256((runtime_identity() if runtime_digest is None else runtime_digest).encode())
    # Include unchanged sources and test helpers: a changed-file-only digest can
    # reuse evidence after switching branches or editing an unselected dependency.
    # Next rewrites this generated declaration when switching dev/build mode.
    # It is excluded from Git change discovery and from content identity.
    taskfiles = {str(p.relative_to(root)) for p in taskfile_paths(root)}
    paths = (set(content_paths(root)) | set(changed_files) | set(CACHE_CONTEXT_FILES) | taskfiles) - VOLATILE_GENERATED_PATHS - set(excluded_paths)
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


@contextlib.contextmanager
def _scoped_env(**updates: str):
    previous = {k: os.environ.get(k) for k in updates}
    os.environ.update(updates)
    try:
        yield
    finally:
        for k, val in previous.items():
            if val is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = val


@contextlib.contextmanager
def managed_isolated_pwa_server(pwa_dir: Path, port: int):
    """Start an owned Next.js dev server on a dedicated port when WFS_PWA_PORT != 3000."""
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
        if probe.connect_ex(("127.0.0.1", port)) == 0:
            raise RuntimeError(
                f"Isolated PWA port {port} is already occupied; pick another WFS_PWA_PORT."
            )
    env = {
        **os.environ,
        "NEXT_PUBLIC_ENVIRONMENT": "test",
        "PORT": str(port),
        "API_INTERNAL_URL": os.environ.get("API_INTERNAL_URL", "http://127.0.0.1:5001"),
        "NEXT_PUBLIC_API_BASE_URL": "",
        "HEARTH_SECRET": "Paris-Montreal",
    }
    next_bin = pwa_dir / "node_modules" / "next" / "dist" / "bin" / "next"
    cmd = [shutil.which("node") or "node", str(next_bin), "dev", "-p", str(port), "-H", "127.0.0.1"]
    proc = subprocess.Popen(
        cmd, cwd=pwa_dir, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, start_new_session=True
    )
    try:
        deadline = time.monotonic() + 60.0
        while time.monotonic() < deadline:
            if proc.poll() is not None:
                err = (proc.stderr.read().decode("utf-8", errors="replace") if proc.stderr else "").strip()
                raise RuntimeError(f"Isolated Next.js dev server exited early ({proc.returncode}): {err}")
            with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
                if sock.connect_ex(("127.0.0.1", port)) == 0:
                    break
            time.sleep(0.2)
        else:
            raise TimeoutError(f"Timed out waiting for isolated Next.js server on 127.0.0.1:{port}")
        yield f"http://127.0.0.1:{port}"
    finally:
        try:
            os.killpg(proc.pid, signal.SIGTERM)
        except ProcessLookupError:
            pass
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            try:
                os.killpg(proc.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            proc.wait()


def run_impacted(
    run_all: bool = False,
    changed_files: list[str] | None = None,
    run_smoke: bool = False,
    runtime_digest: str | None = None,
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
    digest = build_impact_digest(ROOT, changed_files, tests, runtime_digest=runtime_digest)
    external_base_url = os.environ.get("BASE_URL")
    raw_port = os.environ.get("WFS_PWA_PORT")
    if raw_port is None and (ROOT / ".task/swarm-worktree.json").is_file():
        try:
            raw_port = str(json.loads((ROOT / ".task/swarm-worktree.json").read_text(encoding="utf-8")).get("pwa_port", 3000))
        except (OSError, json.JSONDecodeError, TypeError):
            raw_port = None
    isolated_port = int(raw_port or "3000")
    cache_enabled = (not os.environ.get("CI") and os.environ.get("WFS_DISABLE_TEST_CACHE") != "1"
                     and not external_base_url)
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
    if not external_base_url and isolated_port != 3000:
        try:
            with managed_isolated_pwa_server(ROOT / "pwa", isolated_port) as owned_url:
                with _scoped_env(BASE_URL=owned_url):
                    status, detail = run_command(command, timeout=900, cwd=ROOT / "pwa")
        except (OSError, RuntimeError, TimeoutError) as exc:
            print(f"blocked: impact tests: {exc}")
            raise SystemExit(2)
    else:
        status, detail = run_command(command, timeout=900, cwd=ROOT / "pwa")
    if status != 'passed':
        print(f"{status}: impact tests: {detail}")
        raise SystemExit(2 if status == 'blocked' else 1)

    post_test_digest = build_impact_digest(ROOT, changed_files, tests, runtime_digest=runtime_digest)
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
    parser.add_argument('--runtime-digest', default=None)
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> None:
    args = parse_args(argv)
    run_impacted(run_all=args.all, changed_files=args.files, run_smoke=args.smoke, runtime_digest=args.runtime_digest)


if __name__ == "__main__":
    main()

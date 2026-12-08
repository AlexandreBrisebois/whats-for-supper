#!/usr/bin/env python3
"""Read-only Single Responsibility and multi-agent contention audit."""

from __future__ import annotations

import argparse
from collections import defaultdict
import json
from pathlib import Path
import re
import subprocess

ROOT = Path(__file__).resolve().parents[2]

EXCLUDE_PATTERNS = tuple(re.compile(p) for p in (
    r"^pwa/coverage/",
    r"^pwa/src/lib/api/generated/",
    r"(^|/)package-lock\.json$",
    r"(^|/)packages\.lock\.json$",
    r"\.lock$",
    r"^openspec/changes/archive/",
    r"\.(png|jpg|jpeg|gif|webp|pdf|ico|woff2?|svg|trx|pyc)$",
    r"^api/src/RecipeApi/Migrations/",
    r"(^|/)Fixtures/.*\.json$",
    r"base-household-vocabulary\.json$",
    r"^specs/openapi\.yaml$",
))

TEST_PATTERN = re.compile(
    r"(\.(test|spec)\.[cm]?[jt]sx?$|Tests(\.\w+)?\.cs$|(^|/)tests/|(^|/)pwa/e2e/.*\.spec\.ts$)"
)
PARTIAL_CLASS_RE = re.compile(r"\bpartial\s+class\s+(\w+)")
CS_CTOR_RE = re.compile(r"\bpublic\s+(?:partial\s+)?class\s+\w+\s*\(([^)]*)\)", re.S)
CS_REGULAR_CTOR_RE = re.compile(r"\bpublic\s+\w+\s*\(([^)]*)\)\s*(?::\s*base\([^)]*\))?\s*\{", re.S)
TS_IMPORT_RE = re.compile(r"^\s*import\s+", re.M)
REACT_HOOK_RE = re.compile(r"\buse(?:State|Effect|Memo|Callback|Ref|Reducer)\b")
COMMENT_OR_STRING_RE = re.compile(
    r"//.*?$|/\*.*?\*/|\"(?:\\.|[^\"\\])*\"|'(?:\\.|[^'\\])*'", re.M | re.S
)
DECISION_POINT_RE = re.compile(r"\b(?:if|case|catch|for|foreach|while)\b|&&|\|\||\?\?|\s\?\s")
EXEMPT_DIRECT_TEST_PREFIXES = (
    "pwa/e2e/",
    "pwa/src/testing/",
    "pwa/src/test/",
    "pwa/src/types/",
    "api/src/RecipeApi/Dto/",
    "api/src/RecipeApi/Models/",
    "api/src/RecipeApi/Data/Configurations/",
    "api/src/RecipeApi/Infrastructure/DependencyInjection/",
)
GENERIC_ROUTE_STEMS = frozenset({"page", "layout", "route", "index"})


def is_excluded(rel_path: str) -> bool:
    return any(p.search(rel_path) for p in EXCLUDE_PATTERNS)


def is_test_file(rel_path: str) -> bool:
    return bool(TEST_PATTERN.search(rel_path))


def tracked_and_untracked_files(root: Path) -> list[str]:
    out = subprocess.check_output(
        ["git", "ls-files", "--cached", "--others", "--exclude-standard", "-z"],
        cwd=root,
    ).decode("utf-8", errors="replace")
    return sorted({f for f in out.split("\0") if f and (root / f).is_file()})


def git_churn(root: Path, max_commits: int) -> tuple[dict[str, set[str]], dict[str, set[str]]]:
    file_commits: dict[str, set[str]] = defaultdict(set)
    peers: dict[str, set[str]] = defaultdict(set)
    if max_commits <= 0:
        return file_commits, peers
    proc = subprocess.run(
        ["git", "log", "--name-only", "--pretty=format:COMMIT:%H", f"-n{max_commits}"],
        cwd=root, capture_output=True, text=True, check=False,
    )
    if proc.returncode != 0:
        return file_commits, peers
    commit_files: dict[str, list[str]] = defaultdict(list)
    current = None
    for line in proc.stdout.splitlines():
        if line.startswith("COMMIT:"):
            current = line[7:].strip()
        elif current and line.strip():
            commit_files[current].append(line.strip())
    for sha, paths in commit_files.items():
        clean = [p for p in paths if not is_excluded(p)]
        for p in clean:
            file_commits[p].add(sha)
        if len(clean) <= 40:
            for p in clean:
                peers[p].update(other for other in clean if other != p)
    return file_commits, peers


def extract_cs_ctor_stats(text: str) -> tuple[int, int]:
    match = CS_CTOR_RE.search(text) or CS_REGULAR_CTOR_RE.search(text)
    if not match:
        return 0, 0
    raw = match.group(1).strip()
    if not raw:
        return 0, 0
    params = [p.strip() for p in raw.split(",") if p.strip()]
    null_defaults = sum(1 for p in params if re.search(r"=\s*null\b", p))
    return len(params), null_defaults


def count_decision_points(rel_path: str, text: str) -> int:
    if not rel_path.endswith((".cs", ".ts", ".tsx", ".js", ".cjs", ".mjs", ".py")):
        return 0
    cleaned = COMMENT_OR_STRING_RE.sub(" ", text)
    return len(DECISION_POINT_RE.findall(cleaned))


def has_direct_unit_test(
    rel_path: str,
    members: list[str],
    unit_test_dirs: set[Path],
    unit_test_tokens: set[str],
) -> bool:
    if is_test_file(rel_path) or rel_path.startswith(EXEMPT_DIRECT_TEST_PREFIXES):
        return True
    p = Path(rel_path)
    stem = p.stem.split(".")[0]
    if stem.lower() in GENERIC_ROUTE_STEMS:
        return p.parent in unit_test_dirs
    for member in members:
        m_stem = Path(member).stem.split(".")[0]
        if m_stem in unit_test_tokens:
            return True
    return False


def analyze_content(rel_path: str, text: str) -> dict[str, object]:
    loc = len(text.splitlines())
    smells: list[str] = []
    imports = 0
    hooks = 0
    ctor_params = 0
    optional_nulls = 0
    branches = count_decision_points(rel_path, text)

    if rel_path.endswith(".cs"):
        ctor_params, optional_nulls = extract_cs_ctor_stats(text)
        if ctor_params >= 7:
            smells.append(f"{ctor_params} ctor deps")
        if optional_nulls > 0:
            smells.append(f"{optional_nulls} '= null' optional ctor default(s)")
        if "/Controllers/" in rel_path and "RecipeDbContext" in text:
            smells.append("controller injects RecipeDbContext directly")
        dbsets = len(re.findall(r"\bDbSet<", text))
        if dbsets >= 15:
            smells.append(f"{dbsets} DbSets in one context")
        cases = len(re.findall(r"^\s*case\s+", text, re.M))
        if cases >= 3 and "ProcessorName" in text:
            smells.append(f"polymorphic processor switch ({cases} cases)")
    elif rel_path.endswith((".ts", ".tsx", ".js", ".cjs", ".mjs")):
        imports = len(TS_IMPORT_RE.findall(text))
        hooks = len(REACT_HOOK_RE.findall(text))
        if imports >= 20:
            smells.append(f"{imports} imports")
        if hooks >= 20:
            smells.append(f"{hooks} React hooks")
    if is_test_file(rel_path) and loc >= 1500:
        smells.append("append-only test monolith (>=1500 LOC)")

    return {
        "loc": loc,
        "imports": imports,
        "hooks": hooks,
        "ctor_params": ctor_params,
        "optional_null_params": optional_nulls,
        "branches": branches,
        "branch_density": round(branches / max(loc, 1) * 100.0, 1),
        "smells": smells,
    }


def partial_group_key(rel_path: str, text: str) -> str | None:
    if not rel_path.endswith(".cs") or is_test_file(rel_path):
        return None
    match = PARTIAL_CLASS_RE.search(text)
    if not match:
        return None
    parent = str(Path(rel_path).parent)
    return f"{parent}/{match.group(1)}.cs"


def classify_verdict(
    churn: int,
    peer_count: int,
    smells: list[str],
    loc: int,
    *,
    crap_untested: bool = False,
) -> str:
    if (churn >= 12 and peer_count >= 35) or (churn >= 8 and smells) or loc >= 1500:
        return "YES (high-contention swarm bottleneck)"
    if churn <= 3 and peer_count <= 20:
        if crap_untested:
            return "CONDITIONAL (high-branching untested module; pin behavior before editing)"
        return "NO / DEFER (low-churn leaf; refactor only when touched)"
    return "CONDITIONAL (refactor within next authorized slice)"


def audit_repository(
    root: Path,
    *,
    area: str | None = None,
    explicit_paths: list[str] | None = None,
    commits: int = 300,
    min_loc: int = 250,
    include_tests: bool = False,
    top: int = 10,
) -> dict[str, object]:
    all_files = tracked_and_untracked_files(root)
    file_commits, peer_map = git_churn(root, commits)

    explicit_set = {p.strip() for p in (explicit_paths or []) if p.strip()}
    effective_min_loc = 1 if explicit_set else min_loc
    missing_explicit = sorted(p for p in explicit_set if not (root / p).is_file())

    raw_texts: dict[str, str] = {}
    partial_members: dict[str, list[str]] = defaultdict(list)
    unit_test_dirs: set[Path] = set()
    unit_test_tokens: set[str] = set()

    for rel in all_files:
        if is_test_file(rel) and not rel.startswith("pwa/e2e/"):
            unit_test_dirs.add(Path(rel).parent)
            try:
                t_text = (root / rel).read_text(encoding="utf-8")
                unit_test_tokens.update(re.findall(r"\b[A-Za-z_]\w{2,}\b", t_text))
            except (OSError, UnicodeDecodeError):
                pass
        if rel not in explicit_set:
            if is_excluded(rel) or rel.endswith(".md"):
                continue
        try:
            text = (root / rel).read_text(encoding="utf-8")
        except (OSError, UnicodeDecodeError):
            continue
        raw_texts[rel] = text
        pkey = partial_group_key(rel, text)
        if pkey:
            partial_members[pkey].append(rel)

    visited_partials: set[str] = set()
    records: list[dict[str, object]] = []
    test_monoliths: list[dict[str, object]] = []

    for rel, text in sorted(raw_texts.items()):
        is_test = is_test_file(rel)
        pkey = partial_group_key(rel, text)
        members = partial_members.get(pkey, [rel]) if pkey else [rel]

        if len(members) > 1:
            if pkey in visited_partials:
                continue
            visited_partials.add(pkey)
            primary = pkey if pkey in raw_texts else sorted(members)[0]
            combined_text = "\n".join(raw_texts[m] for m in sorted(members))
            metrics = analyze_content(primary, combined_text)
            total_loc = sum(len(raw_texts[m].splitlines()) for m in members)
            metrics["loc"] = total_loc
            metrics["branch_density"] = round(int(metrics["branches"]) / max(total_loc, 1) * 100.0, 1)
            metrics["smells"] = [f"partial class across {len(members)} files", *metrics["smells"]]
            union_commits: set[str] = set()
            union_peers: set[str] = set()
            for m in members:
                union_commits.update(file_commits.get(m, set()))
                union_peers.update(peer_map.get(m, set()) - set(members))
            churn_count = len(union_commits)
            peer_count = len(union_peers)
            target_path = primary
        else:
            metrics = analyze_content(rel, text)
            churn_count = len(file_commits.get(rel, set()))
            peer_count = len(peer_map.get(rel, set()))
            target_path = rel

        if explicit_set and not (explicit_set & set(members)):
            continue
        if area and area.lower() not in target_path.lower():
            continue

        loc = int(metrics["loc"])
        if loc < effective_min_loc:
            continue

        branches = int(metrics["branches"])
        branch_density = float(metrics["branch_density"])
        direct_test = has_direct_unit_test(target_path, members, unit_test_dirs, unit_test_tokens)
        smells = list(metrics["smells"])
        crap_multiplier = 1.0
        crap_untested = False
        if not is_test and branches >= 35 and branch_density >= 12.0 and not direct_test:
            crap_untested = True
            crap_multiplier = 1.25
            smells.append(
                f"CRAP risk: {branches} branches ({branch_density}/100 LOC) with no direct unit/integration test"
            )
        elif not is_test and branches >= 45 and branch_density >= 12.0:
            crap_multiplier = 1.10
            smells.append(f"high branch complexity ({branches} branches, {branch_density}/100 LOC)")

        coupling_bonus = (
            1.0
            + 0.12 * len(smells)
            + 0.01 * int(metrics["imports"])
            + 0.01 * int(metrics["hooks"])
        ) * crap_multiplier
        friction = int(loc * (1.0 + churn_count * 0.45 + peer_count * 0.04) * coupling_bonus)

        entry = {
            "path": target_path,
            "partial_files": sorted(members) if len(members) > 1 else [],
            "loc": loc,
            "branches": branches,
            "branch_density": branch_density,
            "has_direct_test": direct_test,
            "recent_commits": churn_count,
            "cochanged_peers": peer_count,
            "is_test": is_test,
            "smells": smells,
            "friction_score": friction,
            "verdict_hint": classify_verdict(
                churn_count, peer_count, smells, loc, crap_untested=crap_untested
            ),
        }

        if is_test and not include_tests and not explicit_set:
            if loc >= 1000:
                test_monoliths.append(entry)
            continue
        records.append(entry)

    records.sort(key=lambda r: (int(r["friction_score"]), int(r["loc"])), reverse=True)
    test_monoliths.sort(key=lambda r: (int(r["friction_score"]), int(r["loc"])), reverse=True)
    return {
        "area": area,
        "commits_scanned": commits,
        "planned_new_paths": missing_explicit,
        "candidates": records[:top],
        "test_monoliths": test_monoliths[:5],
    }


def render_markdown(report: dict[str, object]) -> str:
    scope = report["area"] or "Repository"
    lines = [
        f"# Swarm Modularity & SRP Audit ({scope})",
        "",
        f"Scanned last {report['commits_scanned']} commits (excluding generated SDKs, coverage, lockfiles, migrations, fixtures, archives, and bundled `specs/openapi.yaml`).",
        "",
        "## Ranked Candidates (Greatest → Least Swarm Friction)",
        "",
    ]
    candidates = report["candidates"]
    if not candidates:
        lines.append("No candidates matched the selected filters.")
    for idx, item in enumerate(candidates, 1):
        partial_note = (
            f" ({len(item['partial_files'])} partial files)" if item["partial_files"] else ""
        )
        smell_text = "; ".join(item["smells"]) if item["smells"] else "size/churn hotspot"
        lines.append(
            f"{idx}. `{item['path']}`{partial_note} — **{item['loc']} LOC** | "
            f"branches: {item.get('branches', 0)} | "
            f"churn: {item['recent_commits']} | peers: {item['cochanged_peers']} | "
            f"friction: {item['friction_score']}"
        )
        lines.append(f"   - Signals: {smell_text}")
        lines.append(f"   - Heuristic: **{item['verdict_hint']}**")

    test_monoliths = report["test_monoliths"]
    if test_monoliths:
        lines.extend(["", "## Top Catch-All Test Monoliths (pass `--include-tests` to rank inline)", ""])
        for item in test_monoliths:
            lines.append(
                f"- `{item['path']}` — **{item['loc']} LOC** | churn: {item['recent_commits']} | "
                f"peers: {item['cochanged_peers']}"
            )

    planned_new = report.get("planned_new_paths") or []
    if planned_new:
        lines.extend(["", "## Planned New Collaborator Paths", ""])
        for p in planned_new:
            lines.append(f"- `{p}` — 0 LOC (planned new file; hotspot diversion target)")

    lines.extend([
        "",
        "Read-only advisory output: confirm responsibilities in source and check `task verify:plan -- <path>` before proposing decomposition.",
        "Findings do not authorize out-of-scope refactoring.",
    ])
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=ROOT, help="Repository root")
    parser.add_argument("--area", help="Filter candidate paths by substring")
    parser.add_argument("--paths", nargs="*", help="Audit specific repository-relative paths")
    parser.add_argument("--commits", type=int, default=300, help="Recent Git commits to scan")
    parser.add_argument("--min-loc", type=int, default=250, help="Minimum LOC threshold")
    parser.add_argument("--top", type=int, default=10, help="Maximum candidates to return")
    parser.add_argument("--include-tests", action="store_true", help="Rank test files inline")
    parser.add_argument("--format", choices=("markdown", "json"), default="markdown")
    args = parser.parse_args(argv)

    report = audit_repository(
        args.root.resolve(),
        area=args.area,
        explicit_paths=args.paths,
        commits=args.commits,
        min_loc=args.min_loc,
        include_tests=args.include_tests,
        top=args.top,
    )
    if args.format == "json":
        print(json.dumps(report, indent=2))
    else:
        print(render_markdown(report))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

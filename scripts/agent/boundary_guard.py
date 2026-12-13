#!/usr/bin/env python3
"""Enforce ratcheted architectural boundaries for multi-agent swarm safety."""

from __future__ import annotations

import argparse
import json
from pathlib import Path
import posixpath
import re
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
import debt_guard

ROOT = Path(__file__).resolve().parents[2]

# Ratcheted legacy allowlists: counts may shrink toward zero, never grow.
LEGACY_DBCONTEXT_CONTROLLERS = frozenset({
    "BootstrapController.cs",
    "HealthController.cs",
    "ManagementController.cs",
    "PdfCaptureController.cs",
    "StreamController.cs",
    "WorkflowController.cs",
})

LEGACY_OPTIONAL_SERVICE_CTORS: dict[str, int] = {
    "DiscoveryService": 1,
    "GroceryExtraRolloverService": 1,
    "GroceryExtraService": 1,
    "HostingService": 1,
    "HostingSharedContext": 1,
    "PdfConversionProcessor": 2,
    "RecipeHeroAgent": 1,
    "RecipeImportReportService": 1,
    "RecipeLexicalSearchRepository": 1,
    "RecipeLifecycleService": 1,
    "RecipeMutationService": 2,
    "RecipePurgeService": 3,
    "RecipeReadyProcessor": 3,
    "RecipeSemanticSearchRepository": 1,
    "RecipeService": 4,
    "RecipeShareBundleService": 2,
    "SearchIndexWorkflow": 4,
    "WebAcquisitionAgent": 2,
}

LEGACY_PWA_CYCLE_EDGES: frozenset[tuple[str, str]] = frozenset({
    ("pwa/src/components/hosting/HostingExpiredCard.tsx", "pwa/src/components/hosting/HostingGuestShell.tsx"),
    ("pwa/src/components/hosting/HostingGuestShell.tsx", "pwa/src/components/hosting/HostingExpiredCard.tsx"),
    ("pwa/src/components/planner/CooksMode.tsx", "pwa/src/components/planner/cooks-mode/CooksModeOverlays.tsx"),
    ("pwa/src/components/planner/cooks-mode/CooksModeOverlays.tsx", "pwa/src/components/recipes/RecipeDetailSheet.tsx"),
    ("pwa/src/components/recipes/RecipeDetailSheet.tsx", "pwa/src/components/recipes/detail/RecipeDetailOverlays.tsx"),
    ("pwa/src/components/recipes/detail/RecipeDetailOverlays.tsx", "pwa/src/components/planner/CooksMode.tsx"),
    ("pwa/src/lib/api/aisle-order.ts", "pwa/src/lib/api/api-client.ts"),
    ("pwa/src/lib/api/api-client.ts", "pwa/src/store/familyStore.ts"),
    ("pwa/src/lib/api/family.ts", "pwa/src/lib/api/api-client.ts"),
    ("pwa/src/lib/api/planner.ts", "pwa/src/lib/planner/supperPlan.ts"),
    ("pwa/src/lib/api/planner.ts", "pwa/src/store/discoveryStore.ts"),
    ("pwa/src/lib/deployment-calendar.ts", "pwa/src/lib/api/planner.ts"),
    ("pwa/src/lib/planner/supperPlan.ts", "pwa/src/lib/api/planner.ts"),
    ("pwa/src/store/discoveryStore.ts", "pwa/src/lib/deployment-calendar.ts"),
    ("pwa/src/store/discoveryStore.ts", "pwa/src/store/weekStore.ts"),
    ("pwa/src/store/familyStore.ts", "pwa/src/lib/api/aisle-order.ts"),
    ("pwa/src/store/familyStore.ts", "pwa/src/lib/api/api-client.ts"),
    ("pwa/src/store/familyStore.ts", "pwa/src/lib/api/family.ts"),
    ("pwa/src/store/week/calendarActions.ts", "pwa/src/lib/api/planner.ts"),
    ("pwa/src/store/week/calendarActions.ts", "pwa/src/lib/deployment-calendar.ts"),
    ("pwa/src/store/week/calendarActions.ts", "pwa/src/store/discoveryStore.ts"),
    ("pwa/src/store/week/calendarActions.ts", "pwa/src/store/week/projections.ts"),
    ("pwa/src/store/week/groceryActions.ts", "pwa/src/lib/api/planner.ts"),
    ("pwa/src/store/week/groceryActions.ts", "pwa/src/lib/deployment-calendar.ts"),
    ("pwa/src/store/week/groceryActions.ts", "pwa/src/store/week/projections.ts"),
    ("pwa/src/store/week/mutationCoordinator.ts", "pwa/src/lib/api/planner.ts"),
    ("pwa/src/store/week/mutationCoordinator.ts", "pwa/src/lib/deployment-calendar.ts"),
    ("pwa/src/store/week/mutationCoordinator.ts", "pwa/src/lib/planner/supperPlan.ts"),
    ("pwa/src/store/week/mutationCoordinator.ts", "pwa/src/store/discoveryStore.ts"),
    ("pwa/src/store/week/mutationCoordinator.ts", "pwa/src/store/week/projections.ts"),
    ("pwa/src/store/week/projections.ts", "pwa/src/lib/api/planner.ts"),
    ("pwa/src/store/week/projections.ts", "pwa/src/lib/deployment-calendar.ts"),
    ("pwa/src/store/week/projections.ts", "pwa/src/lib/planner/supperPlan.ts"),
    ("pwa/src/store/week/projections.ts", "pwa/src/store/discoveryStore.ts"),
    ("pwa/src/store/week/scheduleActions.ts", "pwa/src/lib/api/planner.ts"),
    ("pwa/src/store/week/scheduleActions.ts", "pwa/src/lib/deployment-calendar.ts"),
    ("pwa/src/store/week/scheduleActions.ts", "pwa/src/lib/planner/supperPlan.ts"),
    ("pwa/src/store/week/scheduleActions.ts", "pwa/src/store/discoveryStore.ts"),
    ("pwa/src/store/week/scheduleActions.ts", "pwa/src/store/week/projections.ts"),
    ("pwa/src/store/week/sseActions.ts", "pwa/src/lib/deployment-calendar.ts"),
    ("pwa/src/store/week/sseActions.ts", "pwa/src/lib/planner/supperPlan.ts"),
    ("pwa/src/store/week/sseActions.ts", "pwa/src/store/week/projections.ts"),
    ("pwa/src/store/week/tonightActions.ts", "pwa/src/lib/api/planner.ts"),
    ("pwa/src/store/week/tonightActions.ts", "pwa/src/lib/deployment-calendar.ts"),
    ("pwa/src/store/week/tonightActions.ts", "pwa/src/lib/planner/supperPlan.ts"),
    ("pwa/src/store/week/tonightActions.ts", "pwa/src/store/week/projections.ts"),
    ("pwa/src/store/weekStore.ts", "pwa/src/store/week/calendarActions.ts"),
    ("pwa/src/store/weekStore.ts", "pwa/src/store/week/groceryActions.ts"),
    ("pwa/src/store/weekStore.ts", "pwa/src/store/week/mutationCoordinator.ts"),
    ("pwa/src/store/weekStore.ts", "pwa/src/store/week/projections.ts"),
    ("pwa/src/store/weekStore.ts", "pwa/src/store/week/scheduleActions.ts"),
    ("pwa/src/store/weekStore.ts", "pwa/src/store/week/sseActions.ts"),
    ("pwa/src/store/weekStore.ts", "pwa/src/store/week/tonightActions.ts"),
})

NON_SERVICE_VALUE_TYPES = frozenset({
    "string", "int", "long", "bool", "double", "decimal", "guid",
    "datetimeoffset", "dateonly", "timeonly", "timespan", "cancellationtoken",
})
EXEMPT_PARAM_TYPE_PATTERNS = re.compile(
    r"^(?:ILogger|IOptions|IConfiguration|.*(?:Options|Limits|Weights|Dto|Result|Settings))$"
)
CS_PRIMARY_CTOR_RE = re.compile(
    r"\bpublic\s+(?:partial\s+|sealed\s+)*class\s+(\w+)\s*\(([^)]*)\)", re.S
)
CS_REGULAR_CTOR_RE = re.compile(
    r"\bpublic\s+(\w+)\s*\(([^)]*)\)\s*(?::\s*(?:base|this)\s*\([^)]*\))?\s*\{", re.S
)
TS_IMPORT_RE = re.compile(r"(?:from\s+|import\s*\(\s*|^\s*import\s+)['\"]([^'\"]+)['\"]", re.M)
TS_IMPORT_STMT_RE = re.compile(
    r"^\s*(?:import|export)\s+(.*?)\s+from\s+['\"]([^'\"]+)['\"]"
    r"|^\s*import\s+['\"]([^'\"]+)['\"]"
    r"|import\s*\(\s*['\"]([^'\"]+)['\"]\s*\)",
    re.M | re.S,
)
PWA_INTERNAL_IMPORT_RE = re.compile(
    r"^pwa/src/(components|lib|store|hooks)/([^/]+)/(?:_internal|internal)(?:/|$)"
)
CS_INTERNAL_USING_RE = re.compile(r"\busing\s+RecipeApi\.Services\.(\w+)\.(?:_?Internal)\b")
APP_ROUTE_RE = re.compile(r"^pwa/src/app/\(app\)/([^/]+)/")


def check_controller_dbcontext(root: Path, allowlist: frozenset[str] = LEGACY_DBCONTEXT_CONTROLLERS) -> list[str]:
    violations: list[str] = []
    ctrl_dir = root / "api/src/RecipeApi/Controllers"
    if not ctrl_dir.is_dir():
        return violations
    for path in sorted(ctrl_dir.glob("*Controller.cs")):
        if path.name in allowlist:
            continue
        text = path.read_text(encoding="utf-8")
        if re.search(r"\bRecipeDbContext\b", text):
            rel = path.relative_to(root).as_posix()
            violations.append(
                f"{rel}: controller injects/references RecipeDbContext directly; delegate persistence to a domain service."
            )
    return violations


def count_optional_service_params(raw_params: str) -> list[str]:
    flagged: list[str] = []
    for raw in raw_params.split(","):
        param = raw.strip()
        if not param or not re.search(r"=\s*null\b", param):
            continue
        lhs = re.sub(r"\[[^\]]+\]", "", param.split("=", 1)[0]).strip()
        tokens = lhs.split()
        if len(tokens) < 2:
            continue
        base_type = re.sub(r"<.*>", "", tokens[-2]).rstrip("?")
        if base_type.lower() in NON_SERVICE_VALUE_TYPES:
            continue
        if EXEMPT_PARAM_TYPE_PATTERNS.match(base_type):
            continue
        flagged.append(tokens[-2])
    return flagged


def check_optional_service_ctors(
    root: Path, caps: dict[str, int] = LEGACY_OPTIONAL_SERVICE_CTORS
) -> list[str]:
    violations: list[str] = []
    scan_dirs = (
        root / "api/src/RecipeApi/Services",
        root / "api/src/RecipeApi/Workflows",
    )
    cs_files = sorted(p for d in scan_dirs if d.is_dir() for p in d.rglob("*.cs"))
    for path in cs_files:
        text = path.read_text(encoding="utf-8")
        stem = path.stem.split(".")[0]
        seen_spans: set[tuple[int, int]] = set()
        candidates: list[tuple[str, str]] = []
        for match in CS_PRIMARY_CTOR_RE.finditer(text):
            seen_spans.add(match.span())
            candidates.append((match.group(1), match.group(2)))
        for match in CS_REGULAR_CTOR_RE.finditer(text):
            if match.span() in seen_spans:
                continue
            ctor_name = match.group(1)
            if ctor_name == stem:
                candidates.append((ctor_name, match.group(2)))
        for class_name, raw_params in candidates:
            if class_name.endswith("Exception"):
                continue
            optional_deps = count_optional_service_params(raw_params)
            if not optional_deps:
                continue
            allowed = caps.get(class_name, 0)
            if len(optional_deps) > allowed:
                rel = path.relative_to(root).as_posix()
                violations.append(
                    f"{rel} ({class_name}): {len(optional_deps)} '= null' optional service constructor parameter(s) "
                    f"({', '.join(optional_deps)}) exceeds ratcheted cap of {allowed}; inject required dependencies or extract a collaborator."
                )
    return violations


def resolve_pwa_specifier(from_rel: str, specifier: str) -> str | None:
    if specifier.startswith("@/"):
        return "pwa/src/" + specifier[2:]
    if specifier.startswith("."):
        return posixpath.normpath(posixpath.join(posixpath.dirname(from_rel), specifier))
    return None


def check_pwa_boundaries(root: Path) -> list[str]:
    violations: list[str] = []
    pwa_src = root / "pwa/src"
    if not pwa_src.is_dir():
        return violations

    for path in sorted(pwa_src.rglob("*")):
        if not path.is_file() or path.suffix not in {".ts", ".tsx", ".js", ".jsx"}:
            continue
        rel = path.relative_to(root).as_posix()
        if rel.startswith("pwa/src/lib/api/generated/"):
            continue
        is_test_or_fixture = bool(
            re.search(r"(\.(?:test|spec)\.[cm]?[jt]sx?$|^pwa/src/testing/|^pwa/src/test/)", rel)
        )
        text = path.read_text(encoding="utf-8")
        is_client = bool(re.match(r"^\s*['\"]use client['\"]", text))
        caller_route_match = APP_ROUTE_RE.match(rel)
        caller_route = caller_route_match.group(1) if caller_route_match else None

        for match in TS_IMPORT_RE.finditer(text):
            spec = match.group(1)
            if is_client and (spec == "server-only" or spec == "next/headers"):
                violations.append(
                    f"{rel}: 'use client' module imports server-only API {spec!r}."
                )
            resolved = resolve_pwa_specifier(rel, spec)
            if not resolved:
                continue
            if not is_test_or_fixture and (resolved == "pwa/e2e" or resolved.startswith("pwa/e2e/")):
                violations.append(
                    f"{rel}: production PWA module imports E2E mock/test code ({spec!r})."
                )
            priv_match = re.match(r"^pwa/src/app/\(app\)/([^/]+)/_components(?:/|$)", resolved)
            if not is_test_or_fixture and priv_match and priv_match.group(1) != caller_route:
                target_route = priv_match.group(1)
                violations.append(
                    f"{rel}: imports private route component from '{target_route}/_components' ({spec!r}); move shared UI to pwa/src/components/."
                )
    return violations


def _is_type_only_import_clause(clause: str) -> bool:
    stripped = clause.strip()
    if stripped.startswith(("type ", "type{")):
        return True
    if stripped.startswith("{") and stripped.endswith("}"):
        inner = stripped[1:-1].strip()
        if not inner:
            return True
        parts = [part.strip() for part in inner.split(",") if part.strip()]
        return bool(parts) and all(part.startswith("type ") for part in parts)
    return False


def _resolve_ts_module(from_rel: str, specifier: str, known_files: dict[str, str]) -> str | None:
    base = resolve_pwa_specifier(from_rel, specifier)
    if not base:
        return None
    for candidate in (base, f"{base}.ts", f"{base}.tsx", f"{base}/index.ts", f"{base}/index.tsx"):
        if candidate in known_files:
            return candidate
    return None


def _tarjan_sccs(graph: dict[str, set[str]]) -> list[list[str]]:
    index = 0
    indices: dict[str, int] = {}
    lowlink: dict[str, int] = {}
    stack: list[str] = []
    on_stack: set[str] = set()
    sccs: list[list[str]] = []

    def strongconnect(node: str) -> None:
        nonlocal index
        indices[node] = index
        lowlink[node] = index
        index += 1
        stack.append(node)
        on_stack.add(node)
        for neighbor in sorted(graph[node]):
            if neighbor not in indices:
                strongconnect(neighbor)
                lowlink[node] = min(lowlink[node], lowlink[neighbor])
            elif neighbor in on_stack:
                lowlink[node] = min(lowlink[node], indices[neighbor])
        if lowlink[node] == indices[node]:
            scc: list[str] = []
            while True:
                member = stack.pop()
                on_stack.remove(member)
                scc.append(member)
                if member == node:
                    break
            if len(scc) > 1:
                sccs.append(sorted(scc))

    for node in sorted(graph):
        if node not in indices:
            strongconnect(node)
    return sccs


def check_deep_module_boundaries(
    root: Path, legacy_cycle_edges: frozenset[tuple[str, str]] = LEGACY_PWA_CYCLE_EDGES
) -> list[str]:
    violations: list[str] = []
    pwa_src = root / "pwa/src"
    prod_ts_files: dict[str, str] = {}

    if pwa_src.is_dir():
        for path in sorted(pwa_src.rglob("*")):
            if not path.is_file() or path.suffix not in {".ts", ".tsx", ".js", ".jsx"}:
                continue
            rel = path.relative_to(root).as_posix()
            if "generated" in path.parts or rel.startswith(("pwa/src/testing/", "pwa/src/test/")):
                continue
            text = path.read_text(encoding="utf-8")
            for match in TS_IMPORT_RE.finditer(text):
                spec = match.group(1)
                resolved = resolve_pwa_specifier(rel, spec)
                if not resolved:
                    continue
                internal_match = PWA_INTERNAL_IMPORT_RE.match(resolved)
                if internal_match:
                    bucket, domain = internal_match.group(1), internal_match.group(2)
                    if not rel.startswith(f"pwa/src/{bucket}/{domain}/"):
                        violations.append(
                            f"{rel}: imports internal module {spec!r} outside pwa/src/{bucket}/{domain}/."
                        )
            is_test = bool(re.search(r"\.(?:test|spec)\.[cm]?[jt]sx?$", rel))
            if not is_test and path.suffix in {".ts", ".tsx"}:
                prod_ts_files[rel] = text

    api_dir = root / "api/src/RecipeApi"
    if api_dir.is_dir():
        for path in sorted(api_dir.rglob("*.cs")):
            rel = path.relative_to(root).as_posix()
            text = path.read_text(encoding="utf-8")
            for match in CS_INTERNAL_USING_RE.finditer(text):
                domain = match.group(1)
                if not rel.startswith(f"api/src/RecipeApi/Services/{domain}/"):
                    violations.append(
                        f"{rel}: uses internal namespace RecipeApi.Services.{domain}.Internal outside api/src/RecipeApi/Services/{domain}/."
                    )

    if prod_ts_files:
        graph: dict[str, set[str]] = {rel: set() for rel in prod_ts_files}
        for rel, text in prod_ts_files.items():
            for match in TS_IMPORT_STMT_RE.finditer(text):
                if match.group(1) is not None:
                    if _is_type_only_import_clause(match.group(1)):
                        continue
                    spec = match.group(2)
                else:
                    spec = match.group(3) or match.group(4)
                target = _resolve_ts_module(rel, spec, prod_ts_files)
                if target and target != rel:
                    graph[rel].add(target)

        for scc in _tarjan_sccs(graph):
            scc_set = set(scc)
            for src in scc:
                for dst in sorted(graph[src]):
                    if dst in scc_set and src != dst and (src, dst) not in legacy_cycle_edges:
                        violations.append(
                            f"{src}: introduces non-type runtime import cycle edge to {dst}."
                        )

    return violations


def run_checks(root: Path) -> dict[str, list[str]]:
    caps = debt_guard.load_caps()
    return {
        "debt": debt_guard.check_debt(root, caps),
        "controller_dbcontext": check_controller_dbcontext(root),
        "optional_service_ctors": check_optional_service_ctors(root),
        "pwa_boundaries": check_pwa_boundaries(root),
        "deep_modules": check_deep_module_boundaries(root),
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=ROOT, help="Repository root")
    parser.add_argument("--format", choices=("text", "json"), default="text")
    args = parser.parse_args(argv)

    results = run_checks(args.root.resolve())
    all_violations = [item for group in results.values() for item in group]

    if args.format == "json":
        print(json.dumps({"ok": not all_violations, "violations": results}, indent=2))
    elif all_violations:
        print(f"✗ {len(all_violations)} architectural boundary violation(s):", file=sys.stderr)
        for v in all_violations:
            print(f"  - {v}", file=sys.stderr)
    else:
        print("✓ Architectural boundaries clean (controller DbContext, ctor '= null' ratchet, PWA route/client isolation, no new comments or skipped tests)")
    return 1 if all_violations else 0


if __name__ == "__main__":
    raise SystemExit(main())

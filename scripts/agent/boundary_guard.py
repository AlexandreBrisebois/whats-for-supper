#!/usr/bin/env python3
"""Enforce ratcheted architectural boundaries for multi-agent swarm safety."""

from __future__ import annotations

import argparse
import json
from pathlib import Path
import posixpath
import re
import sys

ROOT = Path(__file__).resolve().parents[2]

# Ratcheted legacy allowlists: counts may shrink toward zero, never grow.
LEGACY_DBCONTEXT_CONTROLLERS = frozenset({
    "BootstrapController.cs",
    "HealthController.cs",
    "ManagementController.cs",
    "PdfCaptureController.cs",
    "RecipeController.cs",
    "StreamController.cs",
    "WorkflowController.cs",
})

LEGACY_OPTIONAL_SERVICE_CTORS: dict[str, int] = {
    "CategorizeRecipeProcessor": 3,
    "DiscoveryService": 1,
    "FamilyService": 2,
    "GroceryExtraRolloverService": 1,
    "GroceryExtraService": 1,
    "GroceryRecomputeService": 2,
    "HostingSharedContext": 1,
    "ManagementService": 3,
    "PdfConversionProcessor": 2,
    "RecipeAgent": 5,
    "RecipeImportReportService": 1,
    "RecipeLexicalSearchRepository": 1,
    "RecipeLifecycleService": 1,
    "RecipeMutationService": 2,
    "RecipePurgeService": 3,
    "RecipeSearchService": 8,
    "RecipeSemanticSearchRepository": 1,
    "RecipeService": 4,
    "RecipeShareBundleService": 2,
    "RecoverySnapshotService": 1,
    "ScheduleService": 5,
    "SearchIndexWorkflow": 4,
    "StructuredRecipeContentStore": 1,
    "WebAcquisitionAgent": 2,
}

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
TS_IMPORT_RE = re.compile(r"(?:from\s+|import\s*\(\s*|^\s*import\s+)['\"]([^'\"]+)['\"]", re.M)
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
    svc_dir = root / "api/src/RecipeApi/Services"
    if not svc_dir.is_dir():
        return violations
    for path in sorted(svc_dir.rglob("*.cs")):
        text = path.read_text(encoding="utf-8")
        for match in CS_PRIMARY_CTOR_RE.finditer(text):
            class_name, raw_params = match.group(1), match.group(2)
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


def run_checks(root: Path) -> dict[str, list[str]]:
    return {
        "controller_dbcontext": check_controller_dbcontext(root),
        "optional_service_ctors": check_optional_service_ctors(root),
        "pwa_boundaries": check_pwa_boundaries(root),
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
        print("✓ Architectural boundaries clean (controller DbContext, ctor '= null' ratchet, PWA route/client isolation)")
    return 1 if all_violations else 0


if __name__ == "__main__":
    raise SystemExit(main())

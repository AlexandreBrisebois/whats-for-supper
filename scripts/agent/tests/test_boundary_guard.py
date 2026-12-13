"""Verify ratcheted architectural boundary guardrails against live repo and synthetic violations."""
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import boundary_guard  # noqa: E402


class BoundaryGuardTests(unittest.TestCase):
    def test_live_repository_passes_all_ratcheted_boundaries(self):
        results = boundary_guard.run_checks(boundary_guard.ROOT)
        self.assertEqual(results, {
            "debt": [],
            "controller_dbcontext": [],
            "optional_service_ctors": [],
            "pwa_boundaries": [],
            "deep_modules": [],
        })

    def test_catches_new_controller_dbcontext_injection_while_honoring_legacy_ratchet(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            ctrl_dir = root / "api/src/RecipeApi/Controllers"
            ctrl_dir.mkdir(parents=True)
            (ctrl_dir / "BootstrapController.cs").write_text(
                "public class BootstrapController(RecipeDbContext db) {}\n", encoding="utf-8"
            )
            (ctrl_dir / "RecipeController.cs").write_text(
                "public class RecipeController(RecipeDbContext db) {}\n", encoding="utf-8"
            )
            violations = boundary_guard.check_controller_dbcontext(root)
            self.assertEqual(len(violations), 1)
            self.assertIn("RecipeController.cs", violations[0])

    def test_catches_new_or_increased_optional_null_service_constructors(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            svc_dir = root / "api/src/RecipeApi/Services"
            svc_dir.mkdir(parents=True)
            # Allowed: value defaults, ILogger/IOptions, and ratcheted count
            (svc_dir / "AllowedService.cs").write_text(
                "public class AllowedService(RecipeDbContext db, ILogger<AllowedService>? log = null, string? tag = null) {}\n",
                encoding="utf-8",
            )
            # Disallowed: brand-new service using '= null' service workaround
            (svc_dir / "SneakyService.cs").write_text(
                "public class SneakyService(RecipeDbContext db, GoToService? goTo = null) {}\n",
                encoding="utf-8",
            )
            violations = boundary_guard.check_optional_service_ctors(root)
            self.assertEqual(len(violations), 1)
            self.assertIn("SneakyService", violations[0])
            self.assertIn("GoToService?", violations[0])

    def test_catches_cross_route_private_imports_e2e_leaks_and_client_server_leaks(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            # Allowed same-route _components import
            planner_page = root / "pwa/src/app/(app)/planner/page.tsx"
            planner_page.parent.mkdir(parents=True)
            planner_page.write_text(
                "import { Header } from './_components/Header';\nexport default function P() { return Header; }\n",
                encoding="utf-8",
            )
            # Violation 1: home importing planner/_components
            home_page = root / "pwa/src/app/(app)/home/page.tsx"
            home_page.parent.mkdir(parents=True)
            home_page.write_text(
                "import { Header } from '@/app/(app)/planner/_components/Header';\n",
                encoding="utf-8",
            )
            # Violation 2: 'use client' importing next/headers + production code importing pwa/e2e
            bad_client = root / "pwa/src/components/BadClient.tsx"
            bad_client.parent.mkdir(parents=True)
            bad_client.write_text(
                "'use client';\nimport { cookies } from 'next/headers';\nimport { setupCommonRoutes } from '../../e2e/mock-api';\n",
                encoding="utf-8",
            )

            violations = boundary_guard.check_pwa_boundaries(root)
            self.assertEqual(len(violations), 3)
            self.assertTrue(any("planner/_components" in v for v in violations))
            self.assertTrue(any("next/headers" in v for v in violations))
            self.assertTrue(any("mock-api" in v for v in violations))
            self.assertEqual(boundary_guard.main(["--root", str(root)]), 1)

    def test_catches_regular_non_primary_optional_null_service_constructor_params(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            svc_dir = root / "api/src/RecipeApi/Services"
            svc_dir.mkdir(parents=True)
            # Pass: regular ctor with required service + optional logger/string
            (svc_dir / "CleanService.cs").write_text(
                "public class CleanService {\n"
                "    public CleanService(RecipeDbContext db, ILogger<CleanService>? log = null, string? tag = null) {}\n"
                "}\n",
                encoding="utf-8",
            )
            self.assertEqual(boundary_guard.check_optional_service_ctors(root), [])

            # Fail: regular ctor with '= null' service param
            (svc_dir / "SneakyRegularService.cs").write_text(
                "public class SneakyRegularService {\n"
                "    public SneakyRegularService(RecipeDbContext db, GoToService? goTo = null) {}\n"
                "}\n",
                encoding="utf-8",
            )
            violations = boundary_guard.check_optional_service_ctors(root)
            self.assertEqual(len(violations), 1)
            self.assertIn("SneakyRegularService", violations[0])
            self.assertIn("GoToService?", violations[0])

            # Pass again once removed
            (svc_dir / "SneakyRegularService.cs").write_text(
                "public class SneakyRegularService {\n"
                "    public SneakyRegularService(RecipeDbContext db, GoToService goTo) {}\n"
                "}\n",
                encoding="utf-8",
            )
            self.assertEqual(boundary_guard.check_optional_service_ctors(root), [])

    def test_deep_module_pwa_internal_imports_enforced_including_tests(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            internal = root / "pwa/src/components/planner/_internal/helper.ts"
            internal.parent.mkdir(parents=True)
            internal.write_text("export const helper = () => 1;\n", encoding="utf-8")

            # Pass: intra-domain import from components/planner/Card.tsx
            planner_card = root / "pwa/src/components/planner/Card.tsx"
            planner_card.write_text(
                "import { helper } from './_internal/helper';\nexport const Card = () => helper();\n",
                encoding="utf-8",
            )
            self.assertEqual(
                boundary_guard.check_deep_module_boundaries(root, legacy_cycle_edges=frozenset()),
                [],
            )

            # Fail: cross-domain import from components/home/Card.tsx and Card.test.tsx
            home_card = root / "pwa/src/components/home/Card.tsx"
            home_card.parent.mkdir(parents=True)
            home_card.write_text(
                "import { helper } from '@/components/planner/_internal/helper';\n",
                encoding="utf-8",
            )
            home_test = root / "pwa/src/components/home/Card.test.tsx"
            home_test.write_text(
                "import { helper } from '@/components/planner/_internal/helper';\n",
                encoding="utf-8",
            )
            violations = boundary_guard.check_deep_module_boundaries(root, legacy_cycle_edges=frozenset())
            self.assertEqual(len(violations), 2)
            self.assertTrue(any("Card.tsx" in v and "_internal" in v for v in violations))
            self.assertTrue(any("Card.test.tsx" in v and "_internal" in v for v in violations))

            # Pass again once fixed
            home_card.write_text("export const HomeCard = () => null;\n", encoding="utf-8")
            home_test.write_text("export const ok = true;\n", encoding="utf-8")
            self.assertEqual(
                boundary_guard.check_deep_module_boundaries(root, legacy_cycle_edges=frozenset()),
                [],
            )

    def test_deep_module_csharp_cross_domain_internal_namespace_enforced(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            planner_svc = root / "api/src/RecipeApi/Services/Planner/PlannerService.cs"
            planner_svc.parent.mkdir(parents=True)
            planner_svc.write_text(
                "using RecipeApi.Services.Planner.Internal;\nnamespace RecipeApi.Services.Planner;\npublic class PlannerService {}\n",
                encoding="utf-8",
            )
            hosting_svc = root / "api/src/RecipeApi/Services/Hosting/HostingService.cs"
            hosting_svc.parent.mkdir(parents=True)
            hosting_svc.write_text(
                "namespace RecipeApi.Services.Hosting;\npublic class HostingService {}\n",
                encoding="utf-8",
            )
            # Pass: intra-domain Internal using is allowed
            self.assertEqual(
                boundary_guard.check_deep_module_boundaries(root, legacy_cycle_edges=frozenset()),
                [],
            )

            # Fail: cross-domain using RecipeApi.Services.Planner.Internal;
            hosting_svc.write_text(
                "using RecipeApi.Services.Planner.Internal;\n"
                "namespace RecipeApi.Services.Hosting;\n"
                "public class HostingService {}\n",
                encoding="utf-8",
            )
            violations = boundary_guard.check_deep_module_boundaries(root, legacy_cycle_edges=frozenset())
            self.assertEqual(len(violations), 1)
            self.assertIn("HostingService.cs", violations[0])
            self.assertIn("Planner.Internal", violations[0])

            # Pass again once removed
            hosting_svc.write_text(
                "namespace RecipeApi.Services.Hosting;\npublic class HostingService {}\n",
                encoding="utf-8",
            )
            self.assertEqual(
                boundary_guard.check_deep_module_boundaries(root, legacy_cycle_edges=frozenset()),
                [],
            )

    def test_deep_module_ts_runtime_cycle_fails_while_type_only_cycle_passes(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            lib_dir = root / "pwa/src/lib"
            lib_dir.mkdir(parents=True)
            a_ts = lib_dir / "a.ts"
            b_ts = lib_dir / "b.ts"

            # Pass: import type cycle is allowed
            a_ts.write_text("import type { B } from './b';\nexport interface A { b?: B }\n", encoding="utf-8")
            b_ts.write_text("import type { A } from './a';\nexport interface B { a?: A }\n", encoding="utf-8")
            self.assertEqual(
                boundary_guard.check_deep_module_boundaries(root, legacy_cycle_edges=frozenset()),
                [],
            )

            # Fail: runtime import cycle a.ts -> b.ts -> a.ts
            a_ts.write_text("import { b } from './b';\nexport const a = () => b;\n", encoding="utf-8")
            b_ts.write_text("import { a } from './a';\nexport const b = () => a;\n", encoding="utf-8")
            violations = boundary_guard.check_deep_module_boundaries(root, legacy_cycle_edges=frozenset())
            self.assertGreaterEqual(len(violations), 1)
            self.assertTrue(any("a.ts" in v and "b.ts" in v for v in violations))

            # Pass again when broken back to type-only
            b_ts.write_text("import type { A } from './a';\nexport type B = A;\nexport const b = 1;\n", encoding="utf-8")
            self.assertEqual(
                boundary_guard.check_deep_module_boundaries(root, legacy_cycle_edges=frozenset()),
                [],
            )


if __name__ == "__main__":
    unittest.main()

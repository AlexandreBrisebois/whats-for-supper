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
            "controller_dbcontext": [],
            "optional_service_ctors": [],
            "pwa_boundaries": [],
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


if __name__ == "__main__":
    unittest.main()

import contextlib
import importlib.util
import io
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from git_fixture import IsolatedGitTestCase
import sys


SCRIPT_PATH = Path(__file__).parents[1] / "test_ops.py"


def load_module():
    spec = importlib.util.spec_from_file_location("test_ops", SCRIPT_PATH)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    module.runtime_identity = lambda: "unit-test-runtime"
    return module


@contextlib.contextmanager
def fake_isolated_server(_pwa_dir, port):
    yield f"http://127.0.0.1:{port}"


class ImpactPlanningTests(IsolatedGitTestCase):
    def mocked_inventory(self, module):
        return tuple(sorted(str(p) for p in module.E2E_DIR.glob('*.spec.ts')))
    def test_shared_detail_and_cooking_select_cross_capability_scenarios(self):
        module = load_module()
        for source, expected in [
            ('pwa/src/components/recipes/RecipeDetailSheet.tsx', 'recipe-ingredient-preview.spec.ts'),
            ('pwa/src/components/planner/CooksMode.tsx', 'prepared-supper.spec.ts'),
            ('pwa/src/components/planner/CooksMode.tsx', 'supper-servings-context.spec.ts'),
        ]:
            with self.subTest(source=source, expected=expected):
                plan = module.build_impact_plan([source])
                self.assertIn(str(module.E2E_DIR / expected), plan.tests)

    def test_source_plus_test_does_not_narrow_shared_component_coverage(self):
        module = load_module()
        source = 'pwa/src/components/recipes/RecipeDetailSheet.tsx'
        for files in [[source, 'pwa/e2e/recipes.spec.ts'], ['pwa/e2e/recipes.spec.ts', source]]:
            with self.subTest(files=files):
                plan = module.build_impact_plan(files)
                self.assertIn(str(module.E2E_DIR / 'recipe-ingredient-preview.spec.ts'), plan.tests)

    def test_deleted_renamed_unknown_and_shared_pwa_inputs_keep_the_complete_mocked_inventory(self):
        module = load_module()
        for paths in [
            ['pwa/src/components/recipes/DeletedDetail.tsx'],
            ['pwa/src/components/planner/CooksMode.tsx', 'pwa/src/components/recipes/RenamedCook.tsx'],
            ['pwa/new-input.ts'], ['pwa/src/store/weekStore.ts'], ['pwa/e2e/mock-api.ts'],
        ]:
            with self.subTest(paths=paths):
                plan = module.build_impact_plan(paths)
                self.assertEqual(plan.tests, self.mocked_inventory(module))
                self.assertTrue(plan.run_all)
        self.assertEqual(module.build_impact_plan(['docs/development.md']).tests, ())

    def test_backend_unit_and_integration_tests_do_not_trigger_all_e2e(self):
        module = load_module()
        plan = module.build_impact_plan(['api/src/RecipeApi.Tests/Services/ScheduleServiceTests.cs'])
        self.assertFalse(plan.run_all)
        self.assertEqual(plan.tests, ())
        self.assertTrue(any('RecipeApi.Tests' in r for r in plan.reasons))

    def test_changed_files_include_untracked_paths(self):
        module = load_module()

        def git_output(command, cwd):
            if "--cached" in command:
                return b"Taskfile.yml\n"
            if "--others" in command:
                return b"pwa/src/lib/api/new-client.ts\n"
            return b"pwa/src/app/(app)/recipes/page.tsx\n"

        with mock.patch.object(module.subprocess, "check_output", side_effect=git_output):
            changed = module.get_changed_files()

        self.assertEqual(
            changed,
            [
                "Taskfile.yml",
                "pwa/src/app/(app)/recipes/page.tsx",
                "pwa/src/lib/api/new-client.ts",
            ],
        )

    def test_changed_files_ignore_next_generated_environment_declaration(self):
        module = load_module()

        def git_output(command, cwd):
            if "--cached" in command or "--others" in command:
                return b""
            return b"pwa/next-env.d.ts\npwa/src/app/(app)/recipes/page.tsx\n"

        with mock.patch.object(module.subprocess, "check_output", side_effect=git_output):
            changed = module.get_changed_files()

        self.assertEqual(changed, ["pwa/src/app/(app)/recipes/page.tsx"])

    def test_shared_recipe_api_wrapper_requires_all_e2e(self):
        module = load_module()
        plan = module.build_impact_plan(["pwa/src/lib/api/recipes.ts"])

        self.assertTrue(plan.run_all)
        self.assertEqual(plan.tests, self.mocked_inventory(module))
        self.assertTrue(any("pwa/src/lib/api/recipes.ts" in reason for reason in plan.reasons))

    def test_shared_recipe_wrapper_widens_mixed_changes_in_either_order(self):
        module = load_module()
        wrapper = "pwa/src/lib/api/recipes.ts"
        browser_test = "pwa/e2e/recipes.spec.ts"
        for changed in [[wrapper, browser_test], [browser_test, wrapper]]:
            with self.subTest(changed=changed):
                plan = module.build_impact_plan(changed)
                self.assertTrue(plan.run_all)
                self.assertEqual(plan.tests, self.mocked_inventory(module))

    def test_shared_generated_client_reports_why_all_e2e_are_required(self):
        module = load_module()
        plan = module.build_impact_plan(["pwa/src/lib/api/generated/models/index.ts"])

        self.assertTrue(plan.run_all)
        self.assertTrue(any("generated client" in reason.lower() for reason in plan.reasons))

    def test_digest_changes_when_untracked_file_content_changes(self):
        module = load_module()
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            changed = root / "new-file.ts"
            changed.write_text("first")

            first = module.build_impact_digest(root, ["new-file.ts"], ["pwa/e2e/recipes.spec.ts"])
            changed.write_text("second")
            second = module.build_impact_digest(root, ["new-file.ts"], ["pwa/e2e/recipes.spec.ts"])

        self.assertNotEqual(first, second)

    def test_success_cache_is_reused_only_for_the_same_digest(self):
        module = load_module()
        with tempfile.TemporaryDirectory() as temp_dir:
            cache_path = Path(temp_dir) / "last-success.json"
            module.write_success_cache(cache_path, "digest-a", ["recipes.spec.ts"])

            self.assertTrue(module.has_success_cache(cache_path, "digest-a", ["recipes.spec.ts"]))
            self.assertFalse(module.has_success_cache(cache_path, "digest-b", ["recipes.spec.ts"]))
            self.assertFalse(module.has_success_cache(cache_path, "digest-a", ["planner.spec.ts"]))

    def test_mutation_during_tests_rejects_success_even_with_cache_disabled(self):
        module = load_module()
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            changed = root / "changed.ts"
            changed.write_text("before")
            cache_path = root / ".task" / "last-success.json"
            tests = [str(root / "recipes.spec.ts")]
            plan = module.ImpactPlan(tuple(tests), ("mapped",), False)

            def run_and_mutate(*args, **kwargs):
                changed.write_text("after")
                return "passed", "exit 0"

            with mock.patch.object(module, "ROOT", root), \
                mock.patch.object(module, "CACHE_PATH", cache_path), \
                mock.patch.object(module, "get_changed_files", return_value=["changed.ts"]), \
                mock.patch.object(module, "build_impact_plan", return_value=plan), \
                mock.patch("finish.run_command", side_effect=run_and_mutate), \
                mock.patch.dict(os.environ, {"WFS_DISABLE_TEST_CACHE": "1"}, clear=True):
                with contextlib.redirect_stdout(io.StringIO()):
                    with self.assertRaises(SystemExit):
                        module.run_impacted()

            post_test_digest = module.build_impact_digest(root, ["changed.ts"], tests)
            self.assertFalse(module.has_success_cache(cache_path, post_test_digest, tests))

    def test_stable_success_caches_pretest_identity_and_reuses_it(self):
        module = load_module()
        with tempfile.TemporaryDirectory() as tmp:
            cache = Path(tmp) / 'cache.json'
            with mock.patch.object(module, 'get_changed_files', return_value=['unknown.ts']), \
                 mock.patch.object(module, 'build_impact_digest', return_value='tested'), \
                 mock.patch.object(module, 'CACHE_PATH', cache), \
                 mock.patch.dict(os.environ, {'WFS_ISOLATED_RUNNER': '1'}, clear=True), \
                 mock.patch.object(module, 'managed_isolated_pwa_server', fake_isolated_server), \
                 mock.patch('finish.run_command', return_value=('passed', 'exit 0')) as run:
                module.run_impacted()
                module.run_impacted()
            self.assertEqual(run.call_count, 1)
            self.assertTrue(module.has_success_cache(cache, 'tested', [str(module.E2E_DIR)]))

    def test_cache_reuses_in_primary_workspace_without_isolated_runner_flag(self):
        module = load_module()
        with tempfile.TemporaryDirectory() as tmp:
            cache = Path(tmp) / 'cache.json'
            with mock.patch.object(module, 'get_changed_files', return_value=['unknown.ts']), \
                 mock.patch.object(module, 'build_impact_digest', return_value='primary-tested'), \
                 mock.patch.object(module, 'CACHE_PATH', cache), \
                 mock.patch.dict(os.environ, {}, clear=True), \
                 mock.patch.object(module, 'managed_isolated_pwa_server', fake_isolated_server), \
                 mock.patch('finish.run_command', return_value=('passed', 'exit 0')) as run, \
                 contextlib.redirect_stdout(io.StringIO()):
                module.run_impacted()
                module.run_impacted()
            self.assertEqual(run.call_count, 1)
            self.assertTrue(module.has_success_cache(cache, 'primary-tested', [str(module.E2E_DIR)]))

    def test_impact_timeout_is_blocked_and_never_cached(self):
        module = load_module()
        with tempfile.TemporaryDirectory() as tmp:
            cache = Path(tmp) / 'cache.json'
            with mock.patch.object(module, 'get_changed_files', return_value=['unknown.ts']), \
                 mock.patch.object(module, 'build_impact_digest', return_value='before'), \
                 mock.patch.object(module, 'CACHE_PATH', cache), \
                 mock.patch.object(module, 'managed_isolated_pwa_server', fake_isolated_server), \
                 mock.patch('finish.run_command', return_value=('blocked', 'TimeoutExpired')) as run:
                with self.assertRaises(SystemExit) as result:
                    module.run_impacted()
            self.assertEqual(result.exception.code, 2)
            self.assertFalse(cache.exists())
            self.assertEqual(run.call_count, 1)

    def test_smoke_plan_selects_existing_mocked_core_specs(self):
        module = load_module()
        plan = module.build_smoke_plan()

        self.assertFalse(plan.run_all)
        self.assertEqual(len(plan.tests), len(module.SMOKE_SPECS))
        self.assertEqual(plan.tests, tuple(sorted(plan.tests)))
        for spec_path in plan.tests:
            path = Path(spec_path)
            self.assertTrue(path.is_file(), f"Missing smoke spec: {spec_path}")
        self.assertTrue(any("--smoke" in reason for reason in plan.reasons))

    def test_smoke_plan_fails_if_configured_spec_is_missing(self):
        module = load_module()
        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaises(FileNotFoundError):
                module.build_smoke_plan(Path(tmp))

    def test_cli_smoke_mode_is_mutually_exclusive_and_isolated_from_impact_cache(self):
        module = load_module()
        args = module.parse_args(["--smoke"])
        self.assertTrue(args.smoke)
        self.assertFalse(args.impact)
        self.assertFalse(args.all)

        for invalid in (["--smoke", "--impact"], ["--smoke", "--all"], []):
            with self.subTest(invalid=invalid):
                with contextlib.redirect_stderr(io.StringIO()):
                    with self.assertRaises(SystemExit):
                        module.parse_args(invalid)

        with tempfile.TemporaryDirectory() as tmp:
            impact_cache = Path(tmp) / "impact.json"
            smoke_cache = Path(tmp) / "smoke.json"
            expected_tests = list(module.build_smoke_plan().tests)
            with mock.patch.object(module, "get_changed_files", return_value=["unknown.ts"]), \
                 mock.patch.object(module, "build_impact_digest", return_value="smoke-digest"), \
                 mock.patch.object(module, "CACHE_PATH", impact_cache), \
                 mock.patch.object(module, "SMOKE_CACHE_PATH", smoke_cache), \
                 mock.patch.dict(os.environ, {"WFS_ISOLATED_RUNNER": "1"}, clear=True), \
                 mock.patch.object(module, "managed_isolated_pwa_server", fake_isolated_server), \
                 mock.patch("finish.run_command", return_value=("passed", "exit 0")) as run:
                with contextlib.redirect_stdout(io.StringIO()):
                    module.main(["--smoke"])
                    module.main(["--smoke"])
            self.assertEqual(run.call_count, 1)
            self.assertEqual(run.call_args[0][0][3:], expected_tests)
            self.assertFalse(impact_cache.exists())
            self.assertTrue(module.has_success_cache(smoke_cache, "smoke-digest", expected_tests))

    def test_backend_service_reverse_traces_to_mapped_controller_specs(self):
        module = load_module()
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "api/src/RecipeApi/Services").mkdir(parents=True)
            (root / "api/src/RecipeApi/Controllers").mkdir(parents=True)
            (root / "api/src/RecipeApi/Program.cs").write_text(
                "builder.Services.AddScoped<HostingSubService>();\n", encoding="utf-8"
            )
            (root / "api/src/RecipeApi/Services/HostingSubService.cs").write_text(
                "public class HostingSubService {}\n", encoding="utf-8"
            )
            (root / "api/src/RecipeApi/Controllers/HostingController.cs").write_text(
                "public class HostingController(HostingSubService svc) : ControllerBase {}\n",
                encoding="utf-8",
            )
            (root / "api/src/RecipeApi/Services/StartupOnlySeeder.cs").write_text(
                "public class StartupOnlySeeder {}\n", encoding="utf-8"
            )

            traced = module.trace_backend_service_specs(
                "api/src/RecipeApi/Services/HostingSubService.cs", root
            )
            self.assertIsNotNone(traced)
            specs, ctrls = traced
            self.assertEqual(ctrls, ["HostingController.cs"])
            self.assertTrue(any("hosting" in Path(s).name for s in specs))

            # Unreferenced / non-controller service conservatively returns None (all E2E)
            self.assertIsNone(
                module.trace_backend_service_specs(
                    "api/src/RecipeApi/Services/StartupOnlySeeder.cs", root
                )
            )

    def test_split_recipe_and_operational_controllers_narrow_instead_of_all_e2e(self):
        module = load_module()
        for path in [
            "api/src/RecipeApi/Controllers/RecipeImportController.cs",
            "api/src/RecipeApi/Controllers/RecipeSearchController.cs",
            "api/src/RecipeApi/Controllers/ManagementController.cs",
            "api/src/RecipeApi/Controllers/BootstrapController.cs",
            "api/src/RecipeApi/Services/Management/BootstrapService.cs",
            "api/src/RecipeApi/Services/Management/FeatureFlagService.cs",
        ]:
            with self.subTest(path=path):
                plan = module.build_impact_plan([path])
                self.assertFalse(plan.run_all)
                self.assertGreater(len(plan.tests), 0)

        health_plan = module.build_impact_plan(["api/src/RecipeApi/Controllers/HealthController.cs"])
        self.assertFalse(health_plan.run_all)
        self.assertEqual(health_plan.tests, ())

        unit_test_plan = module.build_impact_plan(["pwa/src/app/(app)/recipes/page.test.tsx"])
        self.assertFalse(unit_test_plan.run_all)
        self.assertEqual(unit_test_plan.tests, ())

    def test_isolated_pwa_port_wraps_playwright_with_owned_server_base_url(self):
        module = load_module()
        observed_base_url = []

        @contextlib.contextmanager
        def fake_server(_pwa_dir, port):
            yield f"http://127.0.0.1:{port}"

        def record_run(*_args, **_kwargs):
            observed_base_url.append(os.environ.get("BASE_URL"))
            return "passed", "exit 0"

        with tempfile.TemporaryDirectory() as tmp:
            cache = Path(tmp) / "cache.json"
            with mock.patch.object(module, "get_changed_files", return_value=["pwa/e2e/profile.spec.ts"]), \
                 mock.patch.object(module, "build_impact_digest", return_value="iso-digest"), \
                 mock.patch.object(module, "CACHE_PATH", cache), \
                 mock.patch.object(module, "managed_isolated_pwa_server", side_effect=fake_server), \
                 mock.patch.dict(
                     os.environ,
                     {"PATH": os.environ.get("PATH", ""), "WFS_ISOLATED_RUNNER": "1", "WFS_PWA_PORT": "3245"},
                     clear=True,
                 ), \
                 mock.patch("finish.run_command", side_effect=record_run):
                with contextlib.redirect_stdout(io.StringIO()):
                    module.run_impacted()
            self.assertEqual(observed_base_url, ["http://127.0.0.1:3245"])
            self.assertIsNone(os.environ.get("BASE_URL"))
            self.assertTrue(cache.exists())

    def test_configurations_and_di_extensions_reverse_trace_and_hosted_falls_back_to_run_all(self):
        module = load_module()
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "api/src/RecipeApi/Data/Configurations").mkdir(parents=True)
            (root / "api/src/RecipeApi/Infrastructure/DependencyInjection").mkdir(parents=True)
            (root / "api/src/RecipeApi/Services").mkdir(parents=True)
            (root / "api/src/RecipeApi/Controllers").mkdir(parents=True)

            (root / "api/src/RecipeApi/Data/Configurations/HostingConfiguration.cs").write_text(
                "public class HostingConfiguration : IEntityTypeConfiguration<HostingSlot> {\n"
                "    public void Configure(EntityTypeBuilder<HostingSlot> b) {}\n"
                "}\n",
                encoding="utf-8",
            )
            (root / "api/src/RecipeApi/Infrastructure/DependencyInjection/HostingServiceCollectionExtensions.cs").write_text(
                "public static class HostingServiceCollectionExtensions {\n"
                "    public static IServiceCollection AddHosting(this IServiceCollection services) {\n"
                "        services.AddScoped<HostingSubService>();\n"
                "        return services;\n"
                "    }\n"
                "}\n",
                encoding="utf-8",
            )
            (root / "api/src/RecipeApi/Services/HostingSubService.cs").write_text(
                "public class HostingSubService { public HostingSlot? Slot { get; set; } }\n",
                encoding="utf-8",
            )
            (root / "api/src/RecipeApi/Controllers/HostingController.cs").write_text(
                "public class HostingController(HostingSubService svc) : ControllerBase {}\n",
                encoding="utf-8",
            )

            di_rel = "api/src/RecipeApi/Infrastructure/DependencyInjection/HostingServiceCollectionExtensions.cs"
            cfg_rel = "api/src/RecipeApi/Data/Configurations/HostingConfiguration.cs"
            for rel in (di_rel, cfg_rel):
                with self.subTest(rel=rel):
                    traced = module.trace_backend_service_specs(rel, root)
                    self.assertIsNotNone(traced)
                    specs, ctrls = traced
                    self.assertEqual(ctrls, ["HostingController.cs"])
                    self.assertTrue(any("hosting" in Path(s).name for s in specs))
                    with mock.patch.object(module, "ROOT", root):
                        plan = module.build_impact_plan([rel])
                    self.assertFalse(plan.run_all)

            for marker in (
                "services.AddHostedService<HostingWorker>();",
                "services.AddScoped<IWorkflowProcessor, HostingProcessor>();",
            ):
                with self.subTest(marker=marker):
                    (root / di_rel).write_text(
                        "public static class HostingServiceCollectionExtensions {\n"
                        "    public static IServiceCollection AddHosting(this IServiceCollection services) {\n"
                        f"        {marker}\n"
                        "        return services;\n"
                        "    }\n"
                        "}\n",
                        encoding="utf-8",
                    )
                    self.assertIsNone(module.trace_backend_service_specs(di_rel, root))
                    with mock.patch.object(module, "ROOT", root):
                        plan = module.build_impact_plan([di_rel])
                    self.assertTrue(plan.run_all)

    def test_program_startup_usage_and_sql_schema_changes_keep_all_e2e(self):
        module = load_module()
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "api/src/RecipeApi/Services").mkdir(parents=True)
            (root / "api/src/RecipeApi/Controllers").mkdir(parents=True)
            (root / "api/database").mkdir(parents=True)
            (root / "api/database/001_schema.sql").write_text("create table hosting_slot (id int);\n", encoding="utf-8")
            (root / "api/src/RecipeApi/Services/HostingSubService.cs").write_text(
                "public class HostingSubService {}\n", encoding="utf-8"
            )
            (root / "api/src/RecipeApi/Services/StartupSeeder.cs").write_text(
                "public class StartupSeeder(HostingSubService svc) {}\n", encoding="utf-8"
            )
            (root / "api/src/RecipeApi/Controllers/HostingController.cs").write_text(
                "public class HostingController(HostingSubService svc) : ControllerBase {}\n",
                encoding="utf-8",
            )
            program = root / "api/src/RecipeApi/Program.cs"
            registration = "builder.Services.AddScoped<HostingSubService>();\n"

            program.write_text(registration, encoding="utf-8")
            with mock.patch.object(module, "ROOT", root):
                registered_only = module.build_impact_plan(["api/src/RecipeApi/Services/HostingSubService.cs"])
            self.assertFalse(registered_only.run_all)

            program.write_text(
                registration + "await app.Services.GetRequiredService<HostingSubService>().WarmUpAsync();\n",
                encoding="utf-8",
            )
            with mock.patch.object(module, "ROOT", root):
                for path in (
                    "api/src/RecipeApi/Services/HostingSubService.cs",
                    "api/src/RecipeApi/Program.cs",
                    "api/database/001_schema.sql",
                ):
                    with self.subTest(path=path):
                        plan = module.build_impact_plan([path])
                        self.assertTrue(plan.run_all)
                        self.assertEqual(plan.tests, (str(module.E2E_DIR),))

            program.write_text(
                registration + "await app.Services.GetRequiredService<StartupSeeder>().RunAsync();\n",
                encoding="utf-8",
            )
            with mock.patch.object(module, "ROOT", root):
                transitive = module.build_impact_plan(["api/src/RecipeApi/Services/HostingSubService.cs"])
            self.assertTrue(transitive.run_all)

    def test_runtime_identity_detects_small_byte_edits_and_large_size_mtime_edits(self):
        spec = importlib.util.spec_from_file_location("test_ops_real_rt", SCRIPT_PATH)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            pkg_dir = root / "pwa/node_modules/example-pkg"
            pkg_dir.mkdir(parents=True)
            small_file = pkg_dir / "small.js"
            large_file = pkg_dir / "large.bin"
            small_file.write_bytes(b"const a = 1;\n")
            large_file.write_bytes(b"x" * (65 * 1024))

            with mock.patch.object(module, "ROOT", root), \
                 mock.patch.dict(os.environ, {"PLAYWRIGHT_BROWSERS_PATH": str(root / "browsers")}, clear=True):
                baseline = module.runtime_identity()

                # Small (<= 64KB) same-size byte edit
                small_file.write_bytes(b"const a = 2;\n")
                after_small = module.runtime_identity()
                self.assertNotEqual(baseline, after_small)

                # Large (> 64KB) mtime edit
                st = large_file.stat()
                os.utime(large_file, (st.st_atime, st.st_mtime + 10))
                after_mtime = module.runtime_identity()
                self.assertNotEqual(after_small, after_mtime)

                # Large (> 64KB) size edit
                large_file.write_bytes(b"x" * (65 * 1024 + 1))
                after_size = module.runtime_identity()
                self.assertNotEqual(after_mtime, after_size)


if __name__ == "__main__":
    unittest.main()

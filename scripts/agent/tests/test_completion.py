from git_fixture import IsolatedGitTestCase
import contextlib
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

SCRIPTS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SCRIPTS))
import test_ops
import drift


class CompletionTests(IsolatedGitTestCase):
    def finish(self):
        import finish
        return finish

    def test_unknown_and_unmapped_application_impact_runs_all(self):
        for path in ['mystery.bin', 'pwa/src/components/NewWidget.tsx',
                     'api/src/RecipeApi/Services/NewService.cs', 'pwa/e2e/new-helper.ts']:
            with self.subTest(path=path):
                self.assertTrue(test_ops.build_impact_plan([path]).run_all)

    def test_documentation_has_no_e2e_impact(self):
        self.assertFalse(test_ops.build_impact_plan(['docs/help.md']).tests)

    def test_gitignore_is_harness_configuration_for_preparation(self):
        f = self.finish()
        self.assertEqual(f.classes_for(['.gitignore']), {'harness'})
        self.assertIn('test:agent', f.checks_for(['.gitignore']))

    def test_mixed_and_unknown_checks_take_union(self):
        f = self.finish()
        docs = set(f.checks_for(['docs/help.md']))
        harness = set(f.checks_for(['scripts/agent/test_ops.py']))
        app = set(f.checks_for(['pwa/src/app/page.tsx']))
        self.assertEqual(set(f.checks_for(['docs/help.md', 'scripts/agent/test_ops.py',
                                         'pwa/src/app/page.tsx'])), docs | harness | app)
        self.assertTrue((docs | harness | app) <= set(f.checks_for(['unknown.bin'])))
        self.assertIn('database-behavior', f.checks_for(['specs/sql/tables.sql']))

    def test_digest_includes_unchanged_sources_selected_tests_and_runtime(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            p = root / 'unchanged.ts'; p.write_text('one')
            with mock.patch.object(test_ops, 'runtime_identity', return_value='runtime-one'):
                before = test_ops.build_impact_digest(root, [], [])
                p.write_text('two')
                after = test_ops.build_impact_digest(root, [], [])
            self.assertNotEqual(before, after)
            with mock.patch.object(test_ops, 'runtime_identity', return_value='runtime-two'):
                self.assertNotEqual(after, test_ops.build_impact_digest(root, [], []))

    def test_runtime_identity_ignores_vitest_cache_but_detects_installed_dependency_changes(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            cache = root / 'pwa/node_modules/.vite/vitest/results.json'
            dependency = root / 'pwa/node_modules/example-package/index.js'
            cache.parent.mkdir(parents=True)
            dependency.parent.mkdir(parents=True)
            cache.write_text('first result')
            dependency.write_text('first dependency')
            with mock.patch.object(test_ops, 'ROOT', root), \
                 mock.patch.dict(os.environ, {'PLAYWRIGHT_BROWSERS_PATH': str(root / 'browsers')},
                                 clear=True):
                before = test_ops.runtime_identity()
                cache.write_text('second result')
                self.assertEqual(before, test_ops.runtime_identity())
                dependency.write_text('second dependency')
                self.assertNotEqual(before, test_ops.runtime_identity())

    def test_next_environment_rewrites_do_not_change_impact_or_finish_identity(self):
        f = self.finish()
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            generated = root / 'pwa/next-env.d.ts'
            generated.parent.mkdir(parents=True)
            source = root / 'pwa/source.ts'
            source.write_text('export const value = 1;\n')
            generated.write_text('import "./.next/types/routes.d.ts";\n')
            # Include the file explicitly too, as callers may supply changed paths.
            with mock.patch.object(test_ops, 'runtime_identity', return_value='runtime'), \
                 mock.patch.object(f, 'ROOT', root), \
                 mock.patch.object(test_ops, 'get_changed_files', return_value=['pwa/next-env.d.ts']):
                impact_before = test_ops.build_impact_digest(root, ['pwa/next-env.d.ts'], [])
                finish_before = f.identity()
                generated.write_text('import "./.next/dev/types/routes.d.ts";\n')
                self.assertEqual(impact_before, test_ops.build_impact_digest(root, ['pwa/next-env.d.ts'], []))
                self.assertEqual(finish_before, f.identity())
                source.write_text('export const value = 2;\n')
                self.assertNotEqual(impact_before, test_ops.build_impact_digest(root, [], []))
                self.assertNotEqual(finish_before, f.identity())

    def test_tracked_next_environment_declaration_is_excluded_from_digest(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            subprocess.run(['git', 'init', '-q'], cwd=root, check=True)
            generated = root / 'pwa/next-env.d.ts'
            generated.parent.mkdir(parents=True)
            generated.write_text('generated types\n')
            subprocess.run(['git', 'add', 'pwa/next-env.d.ts'], cwd=root, check=True)
            self.assertNotIn('pwa/next-env.d.ts', test_ops.content_paths(root))

    def test_unavailable_service_is_blocked_not_zero_mismatches(self):
        with mock.patch('urllib.request.urlopen', side_effect=OSError('unavailable')) as probe:
            self.assertIsNone(drift.run_endpoint_diff(verbose=False))
        self.assertEqual(probe.call_count, 1)
        with mock.patch.object(sys, 'argv', ['drift.py', '--endpoint-diff']), \
             mock.patch.object(drift, 'run_endpoint_diff', return_value=None), \
             contextlib.redirect_stdout(io.StringIO()) as output:
            with self.assertRaises(SystemExit) as result:
                drift.main()
        self.assertEqual(result.exception.code, 2)
        self.assertNotIn('No drift detected', output.getvalue())

    def test_final_validation_detects_mutation_and_keeps_remaining_not_run(self):
        f = self.finish()
        with mock.patch.object(f, 'identity', side_effect=['before', 'after']), \
             mock.patch.object(f, 'run_check', return_value=('passed', 'ok')):
            results = f.verify(['documentation', 'test:agent'])
        self.assertEqual(results['content']['status'], 'failed')
        self.assertEqual(results['test:agent']['status'], 'not-run')

    def test_verification_timings_separate_checks_from_identity_and_preserve_blockers(self):
        f = self.finish()
        clock = [0.0]

        def identity():
            clock[0] += 2.0
            return 'same'

        def check(*args):
            clock[0] += 3.0
            return 'blocked', 'missing service'

        with mock.patch.object(f, 'identity', side_effect=identity), \
             mock.patch.object(f, 'run_check', side_effect=check), \
             mock.patch('time.perf_counter', side_effect=lambda: clock[0]):
            results = f.verify(['database-behavior'])
        self.assertEqual(results['database-behavior']['status'], 'blocked')
        self.assertEqual(results['database-behavior']['duration_seconds'], 3.0)
        self.assertEqual(results['database-behavior']['identity_duration_seconds'], 2.0)
        self.assertEqual(results['content']['timing'], {
            'initial_identity_seconds': 2.0,
            'identity_seconds': 4.0,
            'identity_calls': 2,
            'checks_seconds': 3.0,
            'total_seconds': 7.0,
        })
        self.assertNotIn('duration_seconds', results['test:api'])

    def test_blocked_check_does_not_skip_independent_checks(self):
        f = self.finish()
        with mock.patch.object(f, 'identity', return_value='same'), \
             mock.patch.object(f, 'run_check', side_effect=[('blocked', 'no DB'), ('passed', 'ok')]):
            results = f.verify(['database-behavior', 'test:agent'])
        self.assertEqual(results['database-behavior']['status'], 'blocked')
        self.assertEqual(results['test:agent']['status'], 'passed')

    def test_impact_tests_run_without_an_isolated_runner_assertion(self):
        f = self.finish()
        with mock.patch.dict(os.environ, {}, clear=True), \
             mock.patch.object(f, 'run_command', return_value=('passed', 'ok')) as run:
            self.assertEqual(f.run_check('agent:test:impact'), ('passed', 'ok'))
        run.assert_called_once_with([sys.executable, '-B', 'scripts/agent/test_ops.py', '--impact', '--files'])

    def test_database_gate_executes_relational_runner_instead_of_permanent_blocker(self):
        f = self.finish()
        runner = mock.Mock()
        runner.run_database_tests.return_value = ('passed', 'database record')
        with mock.patch.dict(sys.modules, {'database_tests': runner}):
            self.assertEqual(f.run_check('database-behavior'), ('passed', 'database record'))
        runner.run_database_tests.assert_called_once_with()

    def test_api_tests_run_without_an_isolated_runner_assertion(self):
        f = self.finish()
        with mock.patch.dict(os.environ, {}, clear=True), \
             mock.patch.object(f, 'run_command', return_value=('passed', 'ok')) as run:
            self.assertEqual(f.run_check('test:api'), ('passed', 'ok'))
        run.assert_called_once_with(['task', 'test:api'])

    def test_timeout_stops_process_group_once_without_retry(self):
        f = self.finish()
        child = mock.Mock(pid=9876, stdout=io.StringIO(''))
        child.wait.side_effect = [subprocess.TimeoutExpired('task', 1), -9]
        with mock.patch.object(f.subprocess, 'Popen', return_value=child) as spawn, \
             mock.patch.object(f.os, 'killpg') as kill:
            self.assertEqual(f.run_command(['task', 'x'], timeout=1)[0], 'blocked')
        self.assertEqual(spawn.call_count, 1)
        kill.assert_called_once()
        self.assertEqual(child.wait.call_count, 2)

    def test_interruption_stops_child_and_records_blocked(self):
        f = self.finish()
        child = mock.Mock(pid=9876, stdout=io.StringIO(''))
        child.wait.side_effect = [KeyboardInterrupt(), -9]
        with mock.patch.object(f.subprocess, 'Popen', return_value=child), \
             mock.patch.object(f.os, 'killpg') as kill:
            self.assertEqual(f.run_command(['task', 'x'])[0], 'blocked')
        kill.assert_called_once()

    def test_failed_check_records_exit_code_and_output_tail(self):
        f = self.finish()
        script = 'import sys; print("first"); print("boom", file=sys.stderr); sys.exit(3)'
        with contextlib.redirect_stdout(io.StringIO()):
            status, detail = f.run_command([sys.executable, '-c', script])
        self.assertEqual(status, 'failed')
        self.assertEqual(detail.splitlines()[0], 'exit 3')
        self.assertIn('first', detail)
        self.assertIn('boom', detail)

    def test_task_wrapped_failure_records_underlying_exit_not_201(self):
        f = self.finish()
        script = 'import sys; print("task: Failed to run task \\"lint\\": exit status 7"); sys.exit(201)'
        with contextlib.redirect_stdout(io.StringIO()):
            status, detail = f.run_command([sys.executable, '-c', script])
        self.assertEqual(status, 'failed')
        self.assertEqual(detail.splitlines()[0], 'exit 7')
        self.assertNotIn('exit 201', detail)

    def test_failure_detail_keeps_only_the_last_output_lines(self):
        f = self.finish()
        script = 'for n in range(100): print(f"line{n}")\nraise SystemExit(1)'
        with contextlib.redirect_stdout(io.StringIO()):
            status, detail = f.run_command([sys.executable, '-c', script])
        self.assertEqual(status, 'failed')
        self.assertIn('line99', detail)
        self.assertNotIn('line0\n', detail + '\n')
        self.assertEqual(len(detail.splitlines()), 1 + f.FAILURE_TAIL_LINES)

    def test_passing_check_output_is_echoed_and_detail_stays_short(self):
        f = self.finish()
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            result = f.run_command([sys.executable, '-c', 'print("visible")'])
        self.assertEqual(result, ('passed', 'exit 0'))
        self.assertIn('visible', out.getvalue())

    def test_reconciliation_does_not_hide_missing_controller_when_api_unavailable(self):
        import api_tools
        endpoint = {'method': 'GET', 'path': '/api/example'}
        with mock.patch.object(api_tools, 'load_spec', return_value={}), \
             mock.patch.object(api_tools, 'get_spec_endpoints', return_value=[endpoint]), \
             mock.patch.object(api_tools, 'get_mock_endpoints', return_value=[endpoint]), \
             mock.patch.object(api_tools, 'get_real_endpoints', return_value=[]), \
             mock.patch.object(api_tools, 'is_api_reachable', return_value=False) as probe, \
             contextlib.redirect_stdout(io.StringIO()):
            with self.assertRaises(SystemExit):
                api_tools.reconcile()
        probe.assert_not_called()

    def test_spec_diff_is_documentation_but_unknown_preparation_blocks_before_writes(self):
        f = self.finish()
        self.assertEqual(f.classes_for(['docs/examples/change.patch']), {'documentation'})
        with mock.patch.object(f, 'run_command') as run:
            self.assertEqual(f.prepare(['unknown.bin']), 2)
        run.assert_not_called()

    def test_docker_compose_migration_configuration_is_contract_not_unknown(self):
        f = self.finish()
        self.assertEqual(f.classes_for(['docker/compose/infrastructure.yml']), {'contract'})
        with mock.patch.object(f, 'run_command', return_value=('passed', 'ok')) as run, \
             mock.patch.object(f.worktree, 'snapshot', return_value={}):
            self.assertEqual(f.prepare(['docker/compose/infrastructure.yml']), 0)
        self.assertEqual(run.call_args_list, [mock.call(['task', 'gen:client'], cwd=None)])

    @contextlib.contextmanager
    def feature_flag_change(self, before, after, path='docker/compose/apps.yml', dirty=None):
        f = self.finish()
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            subprocess.run(['git', 'init', '-q'], cwd=root, check=True)
            subprocess.run(['git', 'config', 'user.email', 'tests@example.com'], cwd=root, check=True)
            subprocess.run(['git', 'config', 'user.name', 'Tests'], cwd=root, check=True)
            (root / '.gitignore').write_text('.task/\n')
            target = root / path
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(before)
            subprocess.run(['git', 'add', '.'], cwd=root, check=True)
            subprocess.run(['git', 'commit', '-qm', 'baseline'], cwd=root, check=True)
            if dirty is not None:
                target.write_text(dirty)
            target.write_text(after)
            with mock.patch.object(f, 'ROOT', root):
                yield f, target, root

    def test_feature_flag_compose_and_smoke_edits_keep_application_checks(self):
        before = 'services:\n  api:\n    environment:\n      EXISTING: value\n'
        after = before + '      WFS_FEATURE_EXAMPLE: ${WFS_FEATURE_EXAMPLE:-off}\n'
        for path in ['docker/compose/apps.yml', 'docker/compose/production.yml',
                     'release-template/synology/compose.yaml', 'docker/compose/smoke.env']:
            old, new = (('EXISTING=value\n', 'EXISTING=value\nWFS_FEATURE_EXAMPLE=off\n')
                        if path.endswith('.env') else (before, after))
            with self.subTest(path=path), self.feature_flag_change(old, new, path) as (f, _, __):
                self.assertEqual(f.classes_for([path]), {'pwa', 'api', 'harness'})
                checks = f.checks_for([path])
                for check in ['test:agent', 'test:api', 'agent:test:impact', 'review:contracts']:
                    self.assertIn(check, checks)
                self.assertNotIn('database-behavior', checks)
                self.assertNotIn('agent:drift:endpoints', checks)
                with mock.patch.object(f, 'run_command') as run:
                    self.assertEqual(f.prepare([path]), 0)
                    run.assert_not_called()
                for real_contract in ['specs/openapi.yaml', 'specs/openapi/paths/recipes.yaml', 'specs/db.sql',
                                      'api/src/RecipeApi/Models/Example.cs', 'unknown.bin']:
                    contract_checks = f.checks_for([path, real_contract])
                    self.assertIn('database-behavior', contract_checks)
                    self.assertIn('test:api', contract_checks)
                    self.assertNotIn('agent:drift:endpoints', contract_checks)
        for openapi_path in ['specs/openapi.yaml', 'specs/openapi/paths/recipes.yaml']:
            openapi_checks = f.checks_for([openapi_path])
            self.assertIn('test:api', openapi_checks)
            self.assertIn('database-behavior', openapi_checks)
            self.assertNotIn('agent:drift:endpoints', openapi_checks)

    def test_other_compose_effects_remain_conservative(self):
        before = 'services:\n  api:\n    environment:\n      EXISTING: value\n'
        flag = '      WFS_FEATURE_EXAMPLE: ${WFS_FEATURE_EXAMPLE:-off}\n'
        for after in [before + flag + '    image: different\n',
                      before + flag + '    volumes: [data:/data]\n',
                      before + '      ConnectionStrings__Default: changed\n',
                      before + flag.replace(':-off', ':-unexpected'),
                      before.replace('environment:', 'labels:') + flag,
                      before.replace('  api:', '  postgres:') + flag,
                      before + flag.replace('${WFS_FEATURE_EXAMPLE:-off}', '${OTHER:-off}')]:
            with self.subTest(after=after), self.feature_flag_change(before, after) as (f, _, __):
                self.assertIn('database-behavior', f.checks_for(['docker/compose/apps.yml']))

    def test_flag_classifier_includes_all_git_effects_and_rejects_mode_changes(self):
        clean = 'services:\n  api:\n    environment:\n      EXISTING: value\n'
        flag = '      WFS_FEATURE_EXAMPLE: ${WFS_FEATURE_EXAMPLE:-off}\n'
        with self.feature_flag_change(clean, clean + flag + '    image: ambient-image\n') as (f, _, __):
            self.assertIn('database-behavior', f.checks_for(['docker/compose/apps.yml']))
        for kind in ['mode', 'deleted']:
            with self.subTest(kind=kind), self.feature_flag_change(clean, clean + flag) as (f, target, _):
                if kind == 'mode':
                    target.chmod(0o755)
                else:
                    target.unlink()
                self.assertIn('database-behavior', f.checks_for(['docker/compose/apps.yml']))

    def test_github_workflows_are_harness_configuration_not_unknown(self):
        f = self.finish()
        self.assertEqual(f.classes_for(['.github/workflows/ci.yml']), {'harness'})
        self.assertEqual(f.classes_for(['.kiro/steering.md', '.claude/launch.json']), {'harness'})
        self.assertEqual(test_ops.build_impact_plan(['.claude/launch.json']).tests, ())
        with mock.patch.object(f, 'run_command') as run:
            self.assertEqual(f.prepare(['.github/workflows/ci.yml']), 0)
        run.assert_not_called()

    def test_pwa_demo_pass_through_keeps_broad_application_checks(self):
        before = ('services:\n  api:\n    environment:\n      DEMO_MODE: ${DEMO_MODE:-false}\n'
                  '  pwa:\n    environment:\n      EXISTING: value\n')
        after = before + '      DEMO_MODE: ${DEMO_MODE:-false}\n'
        for path in ['docker/compose/apps.yml', 'release-template/synology/compose.yaml']:
            with self.subTest(path=path), self.feature_flag_change(before, after, path) as (f, _, __):
                self.assertEqual(f.classes_for([path]), {'pwa', 'api', 'harness'})
                checks = f.checks_for([path])
                for check in ['test:agent', 'lint:pwa', 'lint:api', 'typecheck', 'test:unit',
                              'test:api', 'agent:test:impact', 'review:contracts']:
                    self.assertIn(check, checks)
                self.assertNotIn('database-behavior', checks)
                self.assertNotIn('agent:drift:endpoints', checks)
                for path2 in ['specs/openapi.yaml', 'specs/openapi/paths/recipes.yaml', 'specs/db.sql', 'unknown.bin']:
                    self.assertIn('database-behavior', f.checks_for([path, path2]))
                with mock.patch.object(f, 'run_command') as run:
                    self.assertEqual(f.prepare([path]), 0)
                    run.assert_not_called()

    def test_demo_pass_through_rejects_other_effects_and_wrong_placement(self):
        before = 'services:\n  pwa:\n    environment:\n      EXISTING: value\n'
        addition = '      DEMO_MODE: ${DEMO_MODE:-false}\n'
        for after in [before + addition + '    image: changed\n',
                      before + addition + '    volumes: [data:/data]\n',
                      before + addition + '      POSTGRES_CONNECTION_STRING: changed\n',
                      before + addition.replace(':-false', ':-true'),
                      before + addition.replace('DEMO_MODE:-false', 'OTHER:-false'),
                      before.replace('environment:', 'labels:') + addition,
                      before.replace('  pwa:', '  api:') + addition,
                      before + addition + addition]:
            with self.subTest(after=after), self.feature_flag_change(before, after) as (f, _, __):
                self.assertIn('database-behavior', f.checks_for(['docker/compose/apps.yml']))
        for path in ['docker/compose/production.yml', 'other/compose.yaml']:
            with self.subTest(path=path), self.feature_flag_change(before, before + addition, path) as (f, _, __):
                self.assertIn('database-behavior', f.checks_for([path]))

    def test_demo_pass_through_does_not_hide_other_git_effects(self):
        clean = 'services:\n  pwa:\n    environment:\n      EXISTING: value\n'
        addition = '      DEMO_MODE: ${DEMO_MODE:-false}\n'
        after = clean + addition + '    image: ambient\n'
        with self.feature_flag_change(clean, after) as (f, _, __):
            self.assertIn('database-behavior', f.checks_for(['docker/compose/apps.yml']))

    def test_prepare_generation_and_format_precede_any_verification(self):
        f = self.finish()
        for path in ['specs/openapi.yaml', 'specs/openapi/paths/recipes.yaml']:
            with self.subTest(path=path), \
                 mock.patch.object(f, 'run_command', return_value=('passed', 'ok')) as run, \
                 mock.patch.object(f.worktree, 'snapshot', return_value={}):
                self.assertEqual(f.prepare([path]), 0)
            self.assertEqual(run.call_args_list, [mock.call(['task', 'gen:client'], cwd=None)])

    def test_prepare_gen_client_allows_bundled_openapi_and_generated_client_writes(self):
        f = self.finish()
        with mock.patch.object(f, 'run_command', return_value=('passed', 'ok')), \
             mock.patch.object(f.worktree, 'snapshot', side_effect=[
                 {'specs/openapi.yaml': {'sha256': 'before'},
                  'pwa/src/lib/api/generated/client.ts': {'sha256': 'before'}},
                 {'specs/openapi.yaml': {'sha256': 'after'},
                  'pwa/src/lib/api/generated/client.ts': {'sha256': 'after'}},
             ]):
            self.assertEqual(f.prepare(['specs/openapi/paths/recipes.yaml']), 0)
        with mock.patch.object(f, 'run_command', return_value=('passed', 'ok')), \
             mock.patch.object(f.worktree, 'snapshot', side_effect=[
                 {'specs/openapi.yaml': {'sha256': 'before'}},
                 {'specs/openapi.yaml': {'sha256': 'after'}, 'README.md': {'sha256': 'unexpected'}},
             ]):
            self.assertEqual(f.prepare(['specs/openapi/paths/recipes.yaml']), 2)

    def test_prepare_formats_only_selected_application_files(self):
        f = self.finish()
        paths = ['pwa/src/example.ts', 'api/src/RecipeApi/Example.cs']
        with mock.patch.object(f, 'run_command', return_value=('passed', 'ok')) as run, \
             mock.patch.object(f.worktree, 'snapshot', return_value={}):
            self.assertEqual(f.prepare(paths), 0)
        self.assertEqual(run.call_args_list, [
            mock.call(['npm', 'exec', '--', 'prettier', '--write', '--', 'src/example.ts'],
                      cwd=f.ROOT / 'pwa'),
            mock.call(['dotnet', 'format', '--include', 'src/RecipeApi/Example.cs'],
                      cwd=f.ROOT / 'api'),
        ])

    def test_prepare_blocks_writes_outside_the_calculated_formatter_closure(self):
        f = self.finish()
        with mock.patch.object(f, 'run_command', return_value=('passed', 'ok')), \
             mock.patch.object(f.worktree, 'snapshot', side_effect=[
                 {'pwa/src/example.ts': {'sha256': 'before'}},
                 {'pwa/src/example.ts': {'sha256': 'after'},
                  'api/src/RecipeApi/Unexpected.cs': {'sha256': 'new'}},
             ]):
            self.assertEqual(f.prepare(['pwa/src/example.ts']), 2)

    def test_documentation_checks_new_links_without_expanding_legacy_cleanup(self):
        f = self.finish()
        self.assertEqual(f.introduced_links('[old](missing.md) [new](new.md)',
                                            '[old](missing.md)'), ['new.md'])

    def test_markdown_links_and_documentation_check_support_nextjs_route_groups(self):
        f = self.finish()
        baseline = '[Existing](pwa/src/app/(auth)/login/page.tsx)'
        current = (
            '(see [Existing](pwa/src/app/(auth)/login/page.tsx) and '
            '[Home](pwa/src/app/(app)/home/page.tsx) and '
            '[Welcome](pwa/src/app/(auth)/welcome/page.tsx#L10) and '
            '[BrokenParens](pwa/src/app/(app)/missing.tsx) and '
            '[BrokenPlain](docs/missing.md))'
        )
        self.assertEqual(
            f.introduced_links(current, baseline),
            [
                'pwa/src/app/(app)/home/page.tsx',
                'pwa/src/app/(auth)/welcome/page.tsx#L10',
                'pwa/src/app/(app)/missing.tsx',
                'docs/missing.md',
            ],
        )

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            subprocess.run(['git', 'init', '-q'], cwd=root, check=True)
            subprocess.run(['git', 'config', 'user.email', 'tests@example.com'], cwd=root, check=True)
            subprocess.run(['git', 'config', 'user.name', 'Tests'], cwd=root, check=True)
            home_page = root / 'pwa/src/app/(app)/home/page.tsx'
            welcome_page = root / 'pwa/src/app/(auth)/welcome/page.tsx'
            home_page.parent.mkdir(parents=True)
            welcome_page.parent.mkdir(parents=True)
            home_page.write_text('export default function HomePage() { return null; }\n')
            welcome_page.write_text('export default function WelcomePage() { return null; }\n')
            doc = root / 'docs/routes.md'
            doc.parent.mkdir(parents=True)
            doc.write_text('# Routes\n')
            subprocess.run(['git', 'add', '.'], cwd=root, check=True)
            subprocess.run(['git', 'commit', '-qm', 'baseline'], cwd=root, check=True)

            doc.write_text(
                '# Routes\n\n'
                '- [Home](../pwa/src/app/(app)/home/page.tsx)\n'
                '- [Welcome](../pwa/src/app/(auth)/welcome/page.tsx#L1)\n'
            )
            with mock.patch.object(f, 'ROOT', root):
                status, detail = f.documentation_check(['docs/routes.md'])
                self.assertEqual(status, 'passed', detail)

                _, links = f.documentation_inputs(['docs/routes.md'])
                self.assertTrue(links[str(home_page.resolve())])
                self.assertTrue(links[str(welcome_page.resolve())])

                doc.write_text(
                    '# Routes\n\n'
                    '- [Home](../pwa/src/app/(app)/home/page.tsx)\n'
                    '- [BrokenParens](../pwa/src/app/(app)/missing.tsx)\n'
                    '- [BrokenPlain](missing.md)\n'
                )
                status, detail = f.documentation_check(['docs/routes.md'])
                self.assertEqual(status, 'failed')
                self.assertIn('docs/routes.md: unresolved ../pwa/src/app/(app)/missing.tsx', detail)
                self.assertIn('docs/routes.md: unresolved missing.md', detail)

    def test_taskfile_final_validation_has_no_format_or_process_kill(self):
        from taskfile_loader import load_taskfile_tasks
        tasks = load_taskfile_tasks(SCRIPTS.parents[1])
        self.assertEqual(tasks['verify']['cmds'], ['"{{.PYTHON}}" -B scripts/agent/finish.py {{.CLI_ARGS}}'])
        self.assertEqual(tasks['prepare']['cmds'], ['"{{.PYTHON}}" -B scripts/agent/finish.py --prepare {{.CLI_ARGS}}'])
        for removed in ['agent:prepare', 'agent:finish', 'agent:begin', 'agent:abort', 'agent:session:status']:
            self.assertNotIn(removed, tasks)
        self.assertIn('"{{.PYTHON}}" -B scripts/agent/test_agent.py', tasks['test:agent']['cmds'][0])
        self.assertNotIn({'task': 'format'}, tasks['review']['cmds'])
        self.assertIn('format:check:pwa', tasks['review:validate']['deps'])
        self.assertNotIn({'task': 'dev:kill'}, tasks['review']['cmds'])
        self.assertNotIn({'task': 'test:kill'}, tasks['review']['cmds'])

    def test_checks_for_includes_agent_guards_for_application_and_contract(self):
        f = self.finish()
        self.assertIn('agent:guards', f.checks_for(['pwa/src/example.ts']))
        self.assertIn('agent:guards', f.checks_for(['specs/openapi.yaml']))
        self.assertIn('agent:guards', f.checks_for(['scripts/agent/boundary_guard.py']))
        self.assertNotIn('agent:guards', f.checks_for(['docs/help.md']))
        self.assertIn('design:check', f.checks_for(['docs/design/visual-language/designs/home-journeys.md']))
        self.assertNotIn('design:check', f.checks_for(['docs/help.md']))

    def test_prepare_refreshes_generated_maps_only_for_matching_inputs(self):
        f = self.finish()
        with mock.patch.object(f, 'run_command', return_value=('passed', 'ok')) as run, \
             mock.patch.object(f.worktree, 'snapshot', side_effect=[
                 {}, {'api/src/RecipeApi/Services/ExampleService.cs': {'sha256': 'after'}},
                 {}, {'docs/generated/route-map.md': {'sha256': 'after'}},
                 {}, {'docs/generated/feature-map.md': {'sha256': 'after'}},
             ]):
            self.assertEqual(f.prepare([
                'api/src/RecipeApi/Services/ExampleService.cs',
                'openspec/specs/recipes/spec.md',
            ]), 0)
        called_cmds = [c.args[0] for c in run.call_args_list]
        self.assertIn([sys.executable, '-B', 'scripts/agent/route_map.py'], called_cmds)
        self.assertIn([sys.executable, '-B', 'scripts/agent/feature_map.py'], called_cmds)

    def test_pwa_and_api_changes_run_only_their_stack_checks_while_contract_runs_union(self):
        f = self.finish()
        self.assertEqual(f.classes_for(['pwa/src/components/Foo.tsx']), {'pwa'})
        pwa_checks = f.checks_for(['pwa/src/components/Foo.tsx'])
        for expected in ['lint:pwa', 'format:check:pwa', 'typecheck', 'test:unit', 'agent:test:impact', 'agent:guards']:
            self.assertIn(expected, pwa_checks)
        for skipped in ['lint:api', 'test:api', 'review:contracts', 'database-behavior']:
            self.assertNotIn(skipped, pwa_checks)

        e2e_checks = f.checks_for(['pwa/e2e/recipes.spec.ts'])
        self.assertIn('review:contracts', e2e_checks)
        self.assertNotIn('lint:api', e2e_checks)
        self.assertNotIn('test:api', e2e_checks)
        with mock.patch.object(f, 'run_command', return_value=('passed', 'ok')) as run:
            self.assertEqual(f.run_check('review:contracts', ['pwa/e2e/recipes.spec.ts'])[0], 'passed')
        e2e_cmds = [c.args[0] for c in run.call_args_list]
        self.assertFalse(any('kiota_client.py' in cmd[2] for cmd in e2e_cmds))
        self.assertFalse(any('bundle_openapi.py' in cmd[2] for cmd in e2e_cmds))

        for contract_path in ['specs/openapi.yaml', 'pwa/src/lib/api/generated/models/index.ts']:
            with self.subTest(contract_path=contract_path), \
                 mock.patch.object(f, 'run_command', return_value=('passed', 'ok')) as run:
                self.assertEqual(f.run_check('review:contracts', [contract_path])[0], 'passed')
                cmds = [c.args[0] for c in run.call_args_list]
                self.assertTrue(any('bundle_openapi.py' in cmd[2] for cmd in cmds))
                self.assertTrue(any('kiota_client.py' in cmd[2] for cmd in cmds))

        for api_path in ['api/src/RecipeApi/Services/FooService.cs', 'api/src/RecipeApi.Tests/Services/FooTests.cs']:
            with self.subTest(api_path=api_path):
                self.assertEqual(f.classes_for([api_path]), {'api'})
                api_checks = f.checks_for([api_path])
                for expected in ['lint:api', 'test:api', 'agent:test:impact', 'agent:guards']:
                    self.assertIn(expected, api_checks)
                for skipped in ['lint:pwa', 'format:check:pwa', 'typecheck', 'test:unit', 'review:contracts', 'database-behavior']:
                    self.assertNotIn(skipped, api_checks)

        for contract_path in ['api/src/RecipeApi/Controllers/RecipeController.cs', 'specs/openapi/paths/recipes.yaml']:
            with self.subTest(contract_path=contract_path):
                self.assertEqual(f.classes_for([contract_path]), {'contract'})
                contract_checks = f.checks_for([contract_path])
                for expected in ['lint:pwa', 'test:unit', 'lint:api', 'test:api', 'review:contracts', 'database-behavior']:
                    self.assertIn(expected, contract_checks)

    def test_verify_reuses_runtime_identity_across_intermediate_steps_and_ignores_excluded_paths(self):
        f = self.finish()
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for rel, body in [
                ('pwa/src/a.ts', 'export const a = 1;\n'),
                ('pwa/src/clean.ts', 'export const clean = 1;\n'),
                ('openspec/changes/other/tasks.md', '- [ ] draft\n'),
                ('Taskfile.yml', "version: '3'\n"),
            ]:
                p = root / rel
                p.parent.mkdir(parents=True, exist_ok=True)
                p.write_text(body)

            def repo_files(_root):
                return ['Taskfile.yml', 'openspec/changes/other/tasks.md', 'pwa/src/a.ts', 'pwa/src/clean.ts']

            with mock.patch.object(f, 'ROOT', root), \
                 mock.patch.object(f.test_ops, 'ROOT', root), \
                 mock.patch.object(f.test_ops, 'get_changed_files', return_value=['pwa/src/a.ts', 'openspec/changes/other/tasks.md']), \
                 mock.patch.object(f.test_ops, 'content_paths', side_effect=repo_files), \
                 mock.patch.object(f.test_ops, 'runtime_identity', return_value='rt-1') as rt, \
                 mock.patch.object(f, 'run_check', side_effect=lambda check, *a: (
                     (root / 'openspec/changes/other/tasks.md').write_text('- [x] concurrent\n') if check == 'lint:pwa' else None,
                     ('passed', 'ok')
                 )[1]):
                res = f.verify(
                    ['documentation', 'lint:pwa', 'typecheck'],
                    ['pwa/src/a.ts'],
                    excluded_paths=['openspec/changes/other/tasks.md'],
                )
            self.assertEqual(rt.call_count, 2)
            self.assertEqual(res['content']['status'], 'passed')

            with mock.patch.object(f, 'ROOT', root), \
                 mock.patch.object(f.test_ops, 'ROOT', root), \
                 mock.patch.object(f.test_ops, 'get_changed_files', return_value=['pwa/src/a.ts']), \
                 mock.patch.object(f.test_ops, 'content_paths', side_effect=repo_files), \
                 mock.patch.object(f.test_ops, 'runtime_identity', return_value='rt-1'), \
                 mock.patch.object(f, 'run_check', side_effect=lambda check, *a: (
                     (root / 'pwa/src/clean.ts').write_text('export const clean = 2;\n') if check == 'documentation' else None,
                     ('passed', 'ok')
                 )[1]):
                res_mutated = f.verify(['documentation', 'lint:pwa', 'typecheck'], ['pwa/src/a.ts'])
            self.assertEqual(res_mutated['content']['status'], 'failed')
            self.assertEqual(res_mutated['lint:pwa']['status'], 'not-run')
            self.assertEqual(res_mutated['typecheck']['status'], 'not-run')

    def test_documentation_check_enforces_openspec_500_char_requirement_limit(self):
        f = self.finish()
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            subprocess.run(['git', 'init', '-q'], cwd=root, check=True)
            subprocess.run(['git', 'config', 'user.email', 'tests@example.com'], cwd=root, check=True)
            subprocess.run(['git', 'config', 'user.name', 'Tests'], cwd=root, check=True)
            spec = root / 'openspec/changes/demo/specs/cap/spec.md'
            spec.parent.mkdir(parents=True)
            spec.write_text('# Baseline\n')
            subprocess.run(['git', 'add', '.'], cwd=root, check=True)
            subprocess.run(['git', 'commit', '-qm', 'baseline'], cwd=root, check=True)

            long_body = 'x' * 501
            spec.write_text(
                '## ADDED Requirements\n\n'
                '### Requirement: Keep requirement concise\n'
                f'{long_body}\n\n'
                '#### Scenario: Ok\n'
                '- **WHEN** tested\n- **THEN** passes\n'
            )
            with mock.patch.object(f, 'ROOT', root):
                status, detail = f.documentation_check(['openspec/changes/demo/specs/cap/spec.md'])
                self.assertEqual(status, 'failed')
                self.assertIn('501 chars (> 500 OpenSpec 2.3+ strict limit)', detail)

                spec.write_text(
                    '## ADDED Requirements\n\n'
                    '### Requirement: Keep requirement concise\n'
                    'Short normative body.\n\n'
                    '#### Scenario: Ok\n'
                    '- **WHEN** tested\n- **THEN** passes\n'
                )
                status, detail = f.documentation_check(['openspec/changes/demo/specs/cap/spec.md'])
                self.assertEqual(status, 'passed', detail)

    def test_finish_plan_accepts_nonexistent_planned_paths_and_worker_ownership(self):
        f = self.finish()
        planned = 'api/src/RecipeApi/Services/Hosting/PlannedNewService.cs'
        with mock.patch.object(f.test_ops, 'get_changed_files', return_value=[]), \
             mock.patch.object(sys, 'argv', ['finish.py', '--plan', planned]), \
             contextlib.redirect_stdout(io.StringIO()) as out:
            code = f.main()
        self.assertEqual(code, 0)
        data = json.loads(out.getvalue())
        self.assertIn(planned, data['planned_new_paths'])

        with mock.patch.object(f.test_ops, 'get_changed_files', return_value=[]), \
             mock.patch.object(
                 sys,
                 'argv',
                 [
                     'finish.py',
                     '--plan',
                     '--workers',
                     'api:api/src/RecipeApi/Services/Hosting/A.cs',
                     'pwa:pwa/src/components/hosting/B.tsx',
                 ],
             ), \
             contextlib.redirect_stdout(io.StringIO()) as out:
            code = f.main()
        self.assertEqual(code, 0)
        worker_data = json.loads(out.getvalue())
        self.assertTrue(worker_data['worker_ownership']['ok'])

    def test_finish_plan_detects_direct_and_choke_point_worker_collisions(self):
        f = self.finish()
        with mock.patch.object(f.test_ops, 'get_changed_files', return_value=[]), \
             mock.patch.object(
                 sys, 'argv', ['finish.py', '--plan', '--workers', 'a:pwa/src/a.tsx', 'b:pwa/src/a.tsx']
             ), \
             contextlib.redirect_stdout(io.StringIO()) as out:
            code = f.main()
        self.assertEqual(code, 1)
        direct = json.loads(out.getvalue())['worker_ownership']
        self.assertFalse(direct['ok'])
        self.assertTrue(direct['direct_collisions'])

        for workers in [
            ['a:pwa/src/locales/en/common.json', 'b:pwa/src/locales/fr/common.json'],
            ['a:pwa/e2e/one.spec.ts', 'b:pwa/e2e/two.spec.ts'],
        ]:
            with self.subTest(workers=workers):
                with mock.patch.object(f.test_ops, 'get_changed_files', return_value=[]), \
                     mock.patch.object(sys, 'argv', ['finish.py', '--plan', '--workers', *workers]), \
                     contextlib.redirect_stdout(io.StringIO()) as out:
                    code = f.main()
                self.assertEqual(code, 1)
                choke = json.loads(out.getvalue())['worker_ownership']
                self.assertFalse(choke['ok'])
                self.assertTrue(choke['choke_point_collisions'])

    def test_design_script_and_artifact_classification_and_checks(self):
        f = self.finish()
        self.assertEqual(f.classes_for(['scripts/design/check_designs.py']), {'harness'})
        self.assertIn('design:check', f.checks_for(['scripts/design/check_designs.py']))
        self.assertEqual(
            f.classes_for(['docs/design/visual-language/01-foundations-roles-and-type.html']),
            {'documentation'},
        )
        self.assertIn(
            'design:check',
            f.checks_for(['docs/design/visual-language/01-foundations-roles-and-type.html']),
        )
        self.assertEqual(
            f.classes_for(['docs/design/visual-language/designs/foo-suite.html']),
            {'documentation'},
        )
        self.assertIn(
            'design:check',
            f.checks_for(['docs/design/visual-language/designs/foo-suite.html']),
        )
        self.assertEqual(
            f.classes_for(['docs/design/visual-language/designs/foo-journeys.md']),
            {'documentation'},
        )
        self.assertIn(
            'design:check',
            f.checks_for(['docs/design/visual-language/designs/foo-journeys.md']),
        )

    def test_modularity_audit_records_planned_new_collaborator_paths(self):
        import modularity_audit

        planned = 'api/src/RecipeApi/Services/Hosting/NewCollab.cs'
        report = modularity_audit.audit_repository(
            modularity_audit.ROOT,
            commits=1,
            top=5,
            explicit_paths=[planned],
        )
        self.assertIn(planned, report['planned_new_paths'])
        markdown = modularity_audit.render_markdown(report)
        self.assertIn('Planned New Collaborator Paths', markdown)
        self.assertIn(planned, markdown)

    def test_documentation_check_fails_on_leftover_debug_tag_in_ts(self):
        f = self.finish()
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            ts_file = root / 'pwa/src/components/Sample.ts'
            ts_file.parent.mkdir(parents=True)
            ts_file.write_text('console.log("[DEBUG-a4f2] trace");\n', encoding='utf-8')
            with mock.patch.object(f, 'ROOT', root):
                status, detail = f.documentation_check(['pwa/src/components/Sample.ts'])
            self.assertEqual(status, 'failed')
            self.assertIn('[DEBUG-', detail)


if __name__ == '__main__':
    unittest.main()

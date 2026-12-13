"""PostgreSQL tests are selected out without a database, never skipped."""
from pathlib import Path
import sys
import unittest
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import api_tests
import finish

STRICT = ['--', 'RunConfiguration.TreatNoTestsAsError=true']


class ApiTestSelectionTests(unittest.TestCase):
    def test_excludes_postgres_tests_without_a_database(self):
        self.assertEqual(api_tests.without_postgres([]), ['--filter', api_tests.EXCLUDE, *STRICT])

    def test_narrows_a_requested_filter(self):
        self.assertEqual(
            api_tests.without_postgres(['--filter', 'A|B', '--no-build']),
            ['--filter', f'(A|B)&({api_tests.EXCLUDE})', '--no-build', *STRICT])

    def test_refuses_a_request_for_postgres_tests(self):
        with self.assertRaises(SystemExit) as raised:
            api_tests.without_postgres(['--filter', 'FullyQualifiedName~GroceryPostgresTests'])
        self.assertIn('task test:database', str(raised.exception))

    def test_changed_postgres_tests_select_the_database_run(self):
        for path in ('api/src/RecipeApi.Tests/Integration/AbcPostgresTests.cs',
                     'api/src/RecipeApi.Tests/Infrastructure/PostgresTestDatabase.cs'):
            self.assertIn('database-behavior', finish.checks_for([path]))
        self.assertNotIn('database-behavior',
                         finish.checks_for(['api/src/RecipeApi.Tests/Services/FamilyServiceTests.cs']))

    def test_no_db_runs_dotnet_test_directly_without_docker(self):
        with (
            mock.patch.dict(api_tests.os.environ, {}, clear=True),
            mock.patch.object(api_tests.database_tests, 'database_environment') as db_env,
            mock.patch.object(api_tests.subprocess, 'call', return_value=0) as call,
        ):
            rc = api_tests.run(['--no-db', '--filter', 'FullyQualifiedName~QuantityMathTests'])

        self.assertEqual(rc, 0)
        db_env.assert_not_called()
        call.assert_called_once_with(
            [
                'dotnet', 'test', 'api/src/RecipeApi.Tests/RecipeApi.Tests.csproj',
                '--filter', f'(FullyQualifiedName~QuantityMathTests)&({api_tests.EXCLUDE})',
                *STRICT,
            ],
            cwd=api_tests.database_tests.ROOT,
        )


if __name__ == '__main__':
    unittest.main()

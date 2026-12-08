"""Schema discovery supports the DTO declarations used at the API boundary."""
import contextlib
import importlib.util
import io
from pathlib import Path
import sys
import tempfile
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / 'scripts/agent'))
spec = importlib.util.spec_from_file_location('drift_properties', ROOT / 'scripts/agent/drift.py')
drift = importlib.util.module_from_spec(spec)
spec.loader.exec_module(drift)


class PropertyDiscoveryTests(unittest.TestCase):
    def check(self, declaration, prop, *, required=False):
        with tempfile.TemporaryDirectory() as folder:
            (Path(folder) / 'Choice.cs').write_text(declaration)
            contract = {'components': {'schemas': {'Choice': {
                'properties': {'value': prop},
                'required': ['value'] if required else [],
            }}}}
            with mock.patch.object(drift, 'DTO_DIR', folder), mock.patch.object(drift, 'load_spec', return_value=contract), contextlib.redirect_stdout(io.StringIO()):
                return drift.run_schema_drift(verbose=False)

    def test_combined_attributes_and_qualified_type(self):
        self.assertEqual(0, self.check('''public class Choice {
            [JsonPropertyName("value"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
            public System.Text.Json.JsonElement Value {
                get => value;
                set { this.value = value; }
            }
        }''', {'type': 'object'}))

    def test_expression_bodied_serialized_property(self):
        self.assertEqual(0, self.check('''public record Choice {
            [JsonPropertyName("value")] public string Value => "recipe";
        }''', {'type': 'string'}, required=True))

    def test_required_nullable_record_property(self):
        self.assertEqual(0, self.check('''public record Choice(
            [property: JsonPropertyName("value")] string? Value = null);
        ''', {'type': ['string', 'null']}, required=True))

    def test_nullable_property_still_fails_nonnullable_required_contract(self):
        self.assertEqual(1, self.check('''public record Choice(
            [property: JsonPropertyName("value")] string? Value = null);
        ''', {'type': 'string'}, required=True))

    def test_missing_required_nullable_property_is_still_reported(self):
        self.assertEqual(1, self.check('public class Choice {}',
                                     {'type': ['string', 'null']}, required=True))

    def test_undocumented_public_csharp_dto_property_returns_one(self):
        self.assertEqual(1, self.check('''public class Choice {
            public string Value { get; set; } = "";
            public string UndocumentedExtra { get; set; } = "";
        }''', {'type': 'string'}, required=True))

    def test_json_ignore_without_condition_is_ignored_in_bidirectional_check(self):
        self.assertEqual(0, self.check('''public class Choice {
            public string Value { get; set; } = "";
            [JsonIgnore]
            public string InternalOnly { get; set; } = "";
        }''', {'type': 'string'}, required=True))

    def test_multi_dto_file_scopes_properties_to_matching_type(self):
        self.assertEqual(0, self.check('''public class OtherDto {
            public string OtherOnly { get; set; } = "";
        }
        public class Choice {
            public string Value { get; set; } = "";
        }''', {'type': 'string'}, required=True))

    def test_json_property_name_at_type_is_not_falsely_flagged_under_type(self):
        with tempfile.TemporaryDirectory() as folder:
            (Path(folder) / 'Choice.cs').write_text('''public class Choice {
                [JsonPropertyName("@type")]
                public string Type { get; set; } = "";
            }''', encoding='utf-8')
            contract = {'components': {'schemas': {'Choice': {
                'properties': {'@type': {'type': 'string'}},
                'required': ['@type'],
            }}}}
            with mock.patch.object(drift, 'DTO_DIR', folder), \
                 mock.patch.object(drift, 'load_spec', return_value=contract), \
                 contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(0, drift.run_schema_drift(verbose=False))


class MockDriftAndEndpointTests(unittest.TestCase):
    def test_drift_mocks_catches_non_uuid_recipe_id_in_e2e_and_builders(self):
        import drift_mocks

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            e2e_file = root / 'pwa/e2e/sample.spec.ts'
            e2e_file.parent.mkdir(parents=True)
            e2e_file.write_text("const payload = { recipeId: 'not-a-guid' };\n", encoding='utf-8')

            builder_file = root / 'pwa/src/testing/builders/recipeBuilder.ts'
            builder_file.parent.mkdir(parents=True)
            builder_file.write_text("export const item = { recipeId: 'not-a-guid' };\n", encoding='utf-8')

            e2e_errors = drift_mocks.audit_file(str(e2e_file))
            builder_errors = drift_mocks.audit_file(str(builder_file))
            self.assertTrue(e2e_errors, 'Expected non-UUID recipeId in pwa/e2e to be flagged')
            self.assertTrue(builder_errors, 'Expected non-UUID recipeId in pwa/src/testing/builders to be flagged')

    def test_api_tools_get_mock_endpoints_honors_method_guard(self):
        import api_tools

        spec_doc = {
            'paths': {
                '/api/recipes': {
                    'get': {},
                    'post': {},
                }
            }
        }
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            spec_ts = root / 'pwa/e2e/recipes.spec.ts'
            spec_ts.parent.mkdir(parents=True)
            spec_ts.write_text(
                "await page.route('**/api/recipes', async (route) => {\n"
                "  if (route.request().method() !== 'POST') return route.fallback();\n"
                "  await route.fulfill({ json: {} });\n"
                "});\n",
                encoding='utf-8',
            )
            with mock.patch.object(api_tools, 'ROOT', str(root)):
                endpoints = api_tools.get_mock_endpoints(spec_doc)
            self.assertEqual(endpoints, [{'path': '/api/recipes', 'method': 'POST'}])

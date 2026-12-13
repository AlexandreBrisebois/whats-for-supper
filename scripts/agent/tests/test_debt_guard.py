"""Verify new comments and skipped tests are blocked."""
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import debt_guard


def write(root: Path, rel: str, text: str) -> None:
    path = root / rel
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")


class DebtGuardTests(unittest.TestCase):
    def check(self, files: dict[str, str], caps: dict[str, int] | None = None) -> list[str]:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for rel, text in files.items():
                write(root, rel, text)
            return debt_guard.check_debt(root, caps or {})

    def test_reports_each_new_comment_form(self):
        violations = self.check({
            "api/src/A.cs": "/// <summary>A</summary>\nclass A {}\n",
            "pwa/src/a.tsx": "  {/* note */}\n",
            "scripts/a.py": "value = 1  # trailing\n",
            "scripts/a.cjs": "/* block */\n",
        })
        self.assertEqual(len(violations), 4)

    def test_allows_directives_strings_and_generated_output(self):
        self.assertEqual(self.check({
            "pwa/src/a.ts": "// eslint-disable-next-line no-console\n/// <reference types=\"node\" />\n",
            "pwa/src/lib/api/generated/b.ts": "// generated\n",
            "api/src/Migrations/C.cs": "// generated\n",
            "scripts/a.py": "#!/usr/bin/env python3\nvalue = '# not a comment'\nimport os  # noqa: F401\n",
        }), [])

    def test_capped_file_may_shrink_but_not_grow(self):
        files = {"scripts/a.py": "# one\n# two\n"}
        self.assertEqual(self.check(files, {"scripts/a.py": 3}), [])
        self.assertEqual(len(self.check(files, {"scripts/a.py": 1})), 1)

    def test_reports_skipped_and_focused_tests(self):
        violations = self.check({
            "pwa/e2e/a.spec.ts": "test.skip('a', run);\ntest.describe.only('b', run);\n",
            "api/src/ATests.cs": "[Fact(Skip = \"later\")]\n",
            "scripts/agent/tests/test_a.py": "@unittest.skip('later')\ndef test_a(): pass\n",
        })
        self.assertEqual(len(violations), 4)

    def test_reports_csharp_pragma_warning_disable(self):
        violations = self.check({
            "api/src/A.cs": "#pragma warning disable CS8625\nclass A {}\n",
            "api/src/B.cs": "class B {}\n",
        })
        self.assertEqual(len(violations), 1)
        self.assertIn("api/src/A.cs:1:", violations[0])


if __name__ == "__main__":
    unittest.main()

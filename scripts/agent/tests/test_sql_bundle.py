import tempfile
import unittest
from pathlib import Path

import sql_bundle

ROOT = Path(__file__).resolve().parents[3]


class SqlBundleTests(unittest.TestCase):
    def test_bundler_separates_fragments_with_one_blank_line(self):
        with tempfile.TemporaryDirectory() as directory:
            fragments = Path(directory) / 'api/database/schema.d'
            fragments.mkdir(parents=True)
            (fragments / '010-a.sql').write_bytes(b'SELECT 1;\n')
            (fragments / '020-b.sql').write_bytes(b'SELECT 2;\n')

            self.assertEqual(sql_bundle.assemble('schema', Path(directory)), b'SELECT 1;\n\nSELECT 2;\n')

    def test_fragments_pass_the_staged_whitespace_hook(self):
        for fragment in sorted((ROOT / 'api/database').glob('*.d/*.sql')):
            with self.subTest(fragment=fragment.name):
                text = fragment.read_bytes()
                self.assertFalse(text.endswith(b'\n\n'), 'blank line at end of file')
                self.assertFalse(any(line.endswith((b' ', b'\t')) for line in text.split(b'\n')), 'trailing whitespace')


if __name__ == '__main__':
    unittest.main()

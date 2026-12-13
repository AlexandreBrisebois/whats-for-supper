#!/usr/bin/env python3
"""Assemble api/database/{schema,compatibility}.sql from their per-domain fragments."""
from __future__ import annotations

import argparse
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[2]
NAMES = ('schema', 'compatibility')


def assemble(name, root=ROOT):
    fragments = sorted((root / 'api/database' / f'{name}.d').glob('*.sql'))
    if not fragments:
        raise FileNotFoundError(f'No SQL fragments in api/database/{name}.d')
    # Fragments end at their last statement; the blank line between them belongs to the bundle.
    return b'\n'.join(fragment.read_bytes() for fragment in fragments)


def stale(root=ROOT):
    return [f'api/database/{name}.sql' for name in NAMES
            if (root / f'api/database/{name}.sql').read_bytes() != assemble(name, root)]


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true', help='fail instead of writing')
    options = parser.parse_args(argv)
    if options.check:
        paths = stale()
        for path in paths:
            print(f'{path} does not match its fragments; run `task db:bundle`.', file=sys.stderr)
        return 1 if paths else 0
    for name in NAMES:
        (ROOT / f'api/database/{name}.sql').write_bytes(assemble(name))
    return 0


if __name__ == '__main__':
    sys.exit(main())

#!/usr/bin/env python3
"""Run the API test suite with the PostgreSQL server its shared fixture clones databases from."""
from __future__ import annotations

import os
import re
import socket
import subprocess
import sys
import time

import database_tests

# WFS_TEST_POSTGRES_CONNECTION also switches on the Linux-only qualification suites
# (see `task test:database`), so a server started here is offered to the fixture only.
FIXTURE = 'WFS_TEST_FIXTURE_CONNECTION'
CONNECTION = 'WFS_TEST_POSTGRES_CONNECTION'
EXCLUDE = 'FullyQualifiedName!~PostgresTests'


def without_postgres(extra):
    args = list(extra)
    if '--filter' in args:
        index = args.index('--filter') + 1
        if 'PostgresTests' in args[index]:
            sys.exit('PostgreSQL tests run with `task test:database -- --filter <expr>`.')
        args[index] = f'({args[index]})&({EXCLUDE})'
    else:
        args += ['--filter', EXCLUDE]
    return [*args, '--', 'RunConfiguration.TreatNoTestsAsError=true']


def await_published_port(connection):
    """pg_isready answers inside the container before Docker forwards the host port."""
    port = int(re.search(r'Port=(\d+)', connection)[1])
    for _ in range(60):
        try:
            with socket.create_connection(('127.0.0.1', port), timeout=2) as probe:
                probe.sendall(b'\x00\x00\x00\x08\x04\xd2\x16\x2f')  # PostgreSQL SSLRequest
                if probe.recv(1) in (b'N', b'S'):
                    return
        except OSError:
            pass
        time.sleep(0.5)
    raise database_tests.Unavailable('Temporary PostgreSQL never answered on its published port.')


def run(extra):
    no_db = '--no-db' in extra
    if no_db:
        extra = [arg for arg in extra if arg != '--no-db']
    if no_db or not os.environ.get(CONNECTION, '').strip():
        extra = without_postgres(extra)
    command = ['dotnet', 'test', 'api/src/RecipeApi.Tests/RecipeApi.Tests.csproj', *extra]
    if no_db or os.environ.get(CONNECTION, '').strip() or os.environ.get(FIXTURE, '').strip():
        return subprocess.call(command, cwd=database_tests.ROOT)
    # Disk-backed rather than tmpfs: the fixture keeps hundreds of small databases.
    with database_tests.database_environment({}, storage=(), server=('-c', 'max_connections=500', '-c', 'fsync=off')) as env:
        env[FIXTURE] = env.pop(CONNECTION)
        await_published_port(env[FIXTURE])
        return subprocess.call(command, cwd=database_tests.ROOT, env=env)


if __name__ == '__main__':
    try:
        sys.exit(run(sys.argv[1:]))
    except database_tests.Unavailable as error:
        sys.exit(f'API tests could not get a PostgreSQL server: {error}')

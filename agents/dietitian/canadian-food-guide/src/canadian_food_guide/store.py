from __future__ import annotations

from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import duckdb

HEARTBEAT_KEY = "bootstrap_heartbeat"


class DietitianStore:
    """Private local DuckDB store owned exclusively by the Canadian Food Guide agent."""

    def __init__(self, db_path: Path | str) -> None:
        self.db_path = Path(db_path)
        self._conn: duckdb.DuckDBPyConnection | None = None

    def __enter__(self) -> DietitianStore:
        self.open()
        return self

    def __exit__(self, exc_type, exc, tb) -> None:
        self.close()

    @property
    def connection(self) -> duckdb.DuckDBPyConnection:
        if self._conn is None:
            raise RuntimeError("DietitianStore is not open.")
        return self._conn

    def open(self) -> None:
        if self._conn is not None:
            return
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._conn = duckdb.connect(str(self.db_path))
        self._bootstrap()

    def close(self) -> None:
        if self._conn is not None:
            self._conn.close()
            self._conn = None

    def _bootstrap(self) -> None:
        self.connection.execute(
            """
            CREATE TABLE IF NOT EXISTS agent_metadata (
                key VARCHAR PRIMARY KEY,
                value VARCHAR NOT NULL,
                updated_at TIMESTAMPTZ NOT NULL
            )
            """
        )

    def verify_health(self) -> dict[str, Any]:
        now = datetime.now(UTC)
        stamp = now.isoformat()
        self.connection.execute(
            """
            INSERT INTO agent_metadata (key, value, updated_at)
            VALUES (?, ?, ?)
            ON CONFLICT (key) DO UPDATE SET
                value = excluded.value,
                updated_at = excluded.updated_at
            """,
            [HEARTBEAT_KEY, stamp, now],
        )
        row = self.connection.execute(
            "SELECT value FROM agent_metadata WHERE key = ?",
            [HEARTBEAT_KEY],
        ).fetchone()
        heartbeat = row[0] if row else None
        return {
            "ok": heartbeat == stamp,
            "db_path": str(self.db_path),
            "heartbeat": heartbeat,
        }

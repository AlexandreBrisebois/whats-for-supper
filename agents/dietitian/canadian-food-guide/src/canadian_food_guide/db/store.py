from __future__ import annotations

from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import duckdb

from canadian_food_guide.config import DietitianConfig
from canadian_food_guide.curation.schemas import RuntimeSettings
from canadian_food_guide.db.schema import ALL_APP_TABLES, SCHEMA_DDL

HEARTBEAT_KEY = "bootstrap_heartbeat"
META_APPLY_LIVE = "setting_apply_live"
META_PAUSED = "setting_paused"
META_CNF_INIT = "cnf_initialized_at"


class DietitianStore:
    """Private local DuckDB store owned exclusively by the Canadian Food Guide agent."""

    def __init__(self, db_path: Path | str) -> None:
        self.db_path = Path(db_path)
        self._conn: duckdb.DuckDBPyConnection | None = None

    def __enter__(self) -> DietitianStore:
        self.open()
        return self

    def __exit__(self, exc_type: Any, exc: Any, tb: Any) -> None:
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
        self.connection.execute(SCHEMA_DDL)

    def get_meta(self, key: str, default: str | None = None) -> str | None:
        row = self.connection.execute(
            "SELECT value FROM agent_metadata WHERE key = ?", [key]
        ).fetchone()
        return str(row[0]) if row else default

    def set_meta(self, key: str, value: str, *, now: datetime | None = None) -> None:
        stamp = now or datetime.now(UTC)
        self.connection.execute(
            """
            INSERT INTO agent_metadata (key, value, updated_at)
            VALUES (?, ?, ?)
            ON CONFLICT (key) DO UPDATE SET
                value = excluded.value,
                updated_at = excluded.updated_at
            """,
            [key, value, stamp],
        )

    def get_runtime_settings(self, config: DietitianConfig) -> RuntimeSettings:
        raw_apply = self.get_meta(META_APPLY_LIVE)
        raw_paused = self.get_meta(META_PAUSED)
        apply_live = config.apply_live if raw_apply is None else raw_apply.lower() == "true"
        paused = False if raw_paused is None else raw_paused.lower() == "true"
        return RuntimeSettings(apply_live=apply_live, paused=paused)

    def set_runtime_settings(
        self,
        config: DietitianConfig,
        *,
        apply_live: bool | None = None,
        paused: bool | None = None,
    ) -> RuntimeSettings:
        if apply_live is not None:
            self.set_meta(META_APPLY_LIVE, "true" if apply_live else "false")
        if paused is not None:
            self.set_meta(META_PAUSED, "true" if paused else "false")
        return self.get_runtime_settings(config)

    def is_cnf_initialized(self) -> bool:
        try:
            row = self.connection.execute("SELECT COUNT(*) FROM cnf.food_name").fetchone()
            return bool(row and row[0] > 0)
        except duckdb.CatalogException:
            return False

    def table_counts(self) -> dict[str, int]:
        counts: dict[str, int] = {}
        for table in ALL_APP_TABLES:
            row = self.connection.execute(f"SELECT COUNT(*) FROM {table}").fetchone()
            counts[table] = int(row[0]) if row else 0
        if self.is_cnf_initialized():
            row = self.connection.execute("SELECT COUNT(*) FROM cnf.food_name").fetchone()
            counts["cnf.food_name"] = int(row[0]) if row else 0
        else:
            counts["cnf.food_name"] = 0
        return counts

    def verify_health(self) -> dict[str, Any]:
        stamp = datetime.now(UTC).isoformat()
        self.set_meta(HEARTBEAT_KEY, stamp)
        heartbeat = self.get_meta(HEARTBEAT_KEY)
        return {
            "ok": heartbeat == stamp,
            "db_path": str(self.db_path),
            "heartbeat": heartbeat,
        }

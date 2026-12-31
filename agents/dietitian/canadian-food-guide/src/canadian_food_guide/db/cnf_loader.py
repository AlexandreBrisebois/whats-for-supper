from __future__ import annotations

from datetime import UTC, datetime
from pathlib import Path

from canadian_food_guide.db.store import META_CNF_INIT, DietitianStore

CNF_TABLES: tuple[tuple[str, str, str | None], ...] = (
    ("CNF_Food_Group.csv", "cnf.cnf_food_group", None),
    ("Food_Source.csv", "cnf.food_source", None),
    ("Food_Name.csv", "cnf.food_name", None),
    ("Nutrient_Name.csv", "cnf.nutrient_name", None),
    ("Nutrient_Source.csv", "cnf.nutrient_source", None),
    ("Nutrient_Amount.csv", "cnf.nutrient_amount", "Food_Code, Nutrient_Code"),
    ("Measure_Type.csv", "cnf.measure_type", None),
    ("Measure_Name.csv", "cnf.measure_name", None),
    (
        "Measure_Weight_Conversion.csv",
        "cnf.measure_weight_conversion",
        "Food_Code, Measure_Type_Code, Measure_Code",
    ),
)


def _sql_quote(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


def _collect_counts(store: DietitianStore) -> dict[str, int]:
    counts: dict[str, int] = {}
    for _, table_name, _ in CNF_TABLES:
        row = store.connection.execute(f"SELECT COUNT(*) FROM {table_name}").fetchone()
        counts[table_name] = int(row[0]) if row else 0
    return counts


def init_cnf(
    store: DietitianStore,
    cnf_dir: Path,
    *,
    force: bool = False,
) -> dict[str, int]:
    """Materialize all 9 CNF 2026 CSVs into private DuckDB schema `cnf.*`."""
    if not force and store.is_cnf_initialized():
        return _collect_counts(store)

    cnf_path = Path(cnf_dir)
    for filename, _, _ in CNF_TABLES:
        csv_file = cnf_path / filename
        if not csv_file.is_file():
            raise FileNotFoundError(f"Missing required CNF CSV file: {csv_file}")

    conn = store.connection
    conn.execute("CREATE SCHEMA IF NOT EXISTS cnf;")
    for filename, table_name, order_by in CNF_TABLES:
        csv_literal = _sql_quote(str(cnf_path / filename))
        order_clause = f" ORDER BY {order_by}" if order_by else ""
        conn.execute(
            f"CREATE OR REPLACE TABLE {table_name} AS "
            f"SELECT * FROM read_csv_auto({csv_literal}, header=true, ignore_errors=false)"
            f"{order_clause}"
        )

    store.set_meta(META_CNF_INIT, datetime.now(UTC).isoformat())
    return _collect_counts(store)

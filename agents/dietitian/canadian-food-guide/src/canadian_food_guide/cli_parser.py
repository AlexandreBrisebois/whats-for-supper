from __future__ import annotations

import argparse
from pathlib import Path


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="dietitian-cfg", description="CFG Dietitian Agent CLI.")
    sub = parser.add_subparsers(dest="command", required=True)

    p_hello = sub.add_parser("hello", help="Validate config, DuckDB store, and Strands harness.")
    p_hello.add_argument("--check-mcp", action="store_true", help="Probe WFS /mcp (read-only).")

    p_val = sub.add_parser("validate-profile", help="Validate TOML family profile without PII.")
    p_val.add_argument("--path", type=Path, default=None)

    p_cnf = sub.add_parser("init-cnf", help="Materialize 9 CNF 2026 CSVs into cnf.* schema.")
    p_cnf.add_argument("--force", action="store_true")

    p_sync = sub.add_parser("sync", help="Sync WFS /mcp state into DuckDB.")
    p_sync.add_argument("--full", action="store_true")
    p_sync.add_argument("--from-week", type=int, default=-12)
    p_sync.add_argument("--to-week", type=int, default=2)
    p_sync.add_argument("--no-enrich", action="store_true")

    p_enr = sub.add_parser("enrich", help="Run deterministic DuckDB recipe augmentation.")
    p_enr.add_argument("--force", action="store_true")

    sub.add_parser("status", help="Print operational status JSON (zero PII).")

    p_prev = sub.add_parser("preview", help="Run zero-write Family Preview.")
    p_prev.add_argument("--nudge", type=str, default=None)
    p_prev.add_argument("--week-offset", type=int, default=0)
    p_prev.add_argument("--offline", action="store_true")
    p_prev.add_argument("--json", action="store_true", dest="as_json")

    p_rec = sub.add_parser("recommend", help="Run curation round (Shadow Mode by default).")
    p_rec.add_argument("--apply", action="store_true")
    p_rec.add_argument("--force", action="store_true")
    p_rec.add_argument("--offline", action="store_true")

    p_exp = sub.add_parser("explain", help="Explain a recipe's CFG enrichment.")
    p_exp.add_argument("recipe_id")
    p_exp.add_argument("--offline", action="store_true")

    p_tick = sub.add_parser("tick", help="Run one T4 heartbeat gatekeeper tick.")
    p_tick.add_argument("--force-refresh", action="store_true")
    p_tick.add_argument("--apply", action="store_true")
    p_tick.add_argument("--override-voting-freeze", action="store_true")
    p_tick.add_argument("--offline", action="store_true")

    p_srv = sub.add_parser("serve", help="Run FastAPI Management API + T4 scheduler.")
    p_srv.add_argument("--host", type=str, default=None)
    p_srv.add_argument("--port", type=int, default=None)
    p_srv.add_argument("--no-scheduler", action="store_true")

    p_eval = sub.add_parser("eval", help="Run strands-agents-evals Golden/snapshot benchmark.")
    p_eval.add_argument("--snapshots", type=str, default=None)
    p_eval.add_argument("--model", type=str, default=None)
    p_eval.add_argument("--compare", type=str, default=None)
    p_eval.add_argument("--offline", action="store_true")
    return parser

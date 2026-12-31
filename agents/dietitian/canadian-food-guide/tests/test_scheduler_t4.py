from __future__ import annotations

import asyncio
import json
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from zoneinfo import ZoneInfo

from canadian_food_guide.config import DietitianConfig
from canadian_food_guide.db.store import DietitianStore
from canadian_food_guide.ops.preview import render_preview_markdown, run_preview
from canadian_food_guide.ops.scheduler import (
    compute_next_heartbeat,
    decide_t4_action,
    heartbeat_loop,
    run_tick,
)


def _seed_base_round(store: DietitianStore, now: datetime, *, fingerprint: str = "fp-1") -> None:
    conn = store.connection
    store.set_meta("plan_state_fingerprint", fingerprint, now=now)
    empty_ctx = {
        "target_week_start": "2026-04-20",
        "open_weeknights": 4,
        "open_weekends": 1,
        "non_cooking_counts": {},
        "committed_custom_proteins": [],
        "open_before_mystery": 0,
        "max_consecutive_non_cook": 0,
        "policy_prep_cap_100pct_weeknight": False,
        "policy_weekend_guest_active": True,
        "policy_leftover_batch_bonus": False,
        "policy_avoid_huge_batch_waste": False,
        "has_voting_open": False,
        "protected_upcoming_recipe_ids": [],
        "recent_cooked_cooldown_ids": [],
        "recent_4wk_protein_counts": {},
        "multi_dish_rollups": [],
    }
    empty_bal = {
        "total_subsets": 1,
        "passing_subsets": 1,
        "pass_rate": 1.0,
        "median_vf_share": 0.5,
        "median_fibre_g": 8.0,
        "worst_p95_sat_trans_g": 2.0,
        "worst_p95_sodium_mg": 400.0,
        "distinct_cuisines": 1,
        "distinct_formats": 1,
        "distinct_protein_families": 1,
        "fish_plant_veg_count": 1,
    }
    conn.execute(
        """
        INSERT INTO suggestion_rounds (
            round_id, created_at, trigger_kind, t4_action, llm_mode, model_id,
            applied_to_mcp, target_week_start, plan_state_fingerprint,
            window_context_json, gap_digest_json, guardrail_audit_json,
            balance_report_json, frozen_eval_snapshot_json
        ) VALUES (
            'rnd-0', ?, 'tick', 'FULL_REFRESH', 'offline_deterministic', 'stub',
            FALSE, '2026-04-20', ?, ?, '[]', '{}', ?, '{}'
        )
        """,
        [now - timedelta(hours=4), fingerprint, json.dumps(empty_ctx), json.dumps(empty_bal)],
    )


def test_compute_next_heartbeat_local_tz() -> None:
    tz = ZoneInfo("America/Toronto")
    now = datetime(2026, 4, 20, 10, 0, tzinfo=tz)
    nxt = compute_next_heartbeat(now, "America/Toronto", ("02:30", "13:30", "21:30"))
    assert nxt == datetime(2026, 4, 20, 13, 30, tzinfo=tz)

    late = datetime(2026, 4, 20, 22, 0, tzinfo=tz)
    nxt_day = compute_next_heartbeat(late, "America/Toronto", ("02:30", "13:30", "21:30"))
    assert nxt_day == datetime(2026, 4, 21, 2, 30, tzinfo=tz)


def test_decide_t4_action_states(tmp_path: Path) -> None:
    now = datetime(2026, 4, 20, 14, 0, tzinfo=UTC)
    db_path = tmp_path / "dietitian.duckdb"
    with DietitianStore(db_path) as store:
        action, _ = decide_t4_action(store, now=now)
        assert action == "FULL_REFRESH"

        _seed_base_round(store, now, fingerprint="fp-1")
        store.connection.execute(
            """
            INSERT INTO wfs_active_suggestions (recipe_id, intent, priority, expires_at, synced_at)
            VALUES ('r1', 'boost', 1, ?, ?)
            """,
            [now + timedelta(days=5), now],
        )
        assert decide_t4_action(store, now=now)[0] == "NO_OP"

        store.set_meta("setting_paused", "true", now=now)
        assert decide_t4_action(store, now=now)[0] == "PAUSED"
        assert decide_t4_action(store, now=now, force_refresh=True)[0] == "FULL_REFRESH"

        store.set_meta("setting_paused", "false", now=now)
        store.connection.execute(
            """
            INSERT INTO wfs_meal_plan_weeks (week_start_date, week_offset, status, synced_at)
            VALUES ('2026-04-20', 0, 'VotingOpen', ?)
            """,
            [now],
        )
        assert decide_t4_action(store, now=now)[0] == "VOTING_OPEN_FREEZE"
        assert decide_t4_action(store, now=now, override_voting_freeze=True)[0] == "NO_OP"

        store.connection.execute(
            "UPDATE wfs_meal_plan_weeks SET status = 'Draft' WHERE week_start_date = '2026-04-20'"
        )
        store.connection.execute(
            """
            INSERT INTO operator_nudges (
                nudge_id, created_at, note, scope, max_slots, extracted_tags_json, status
            ) VALUES ('n1', ?, 'salmon', 'next_round', 2, '{}', 'queued')
            """,
            [now],
        )
        assert decide_t4_action(store, now=now)[0] == "FULL_REFRESH"


def test_decide_and_execute_reserve_repair_zero_llm(tmp_path: Path) -> None:
    now = datetime(2026, 4, 20, 14, 0, tzinfo=UTC)
    cfg = DietitianConfig(
        wfs_mcp_url="http://localhost:9001/mcp",
        hearth_secret="s",
        agent_id="dietitian.canadian-food-guide",
        db_path=tmp_path / "dietitian.duckdb",
        auth_mode="offline_stub",
    )
    with DietitianStore(cfg.db_path) as store:
        _seed_base_round(store, now, fingerprint="fp-1")
        for idx in range(1, 11):
            rid = f"r{idx}"
            store.connection.execute(
                """
                INSERT INTO wfs_recipes (id, title, schema_org_json, content_hash, synced_at)
                VALUES (?, ?, '{}', 'h', ?)
                """,
                [rid, f"Recipe {idx}", now],
            )
            store.connection.execute(
                """
                INSERT INTO wfs_active_suggestions (
                    recipe_id, intent, priority, expires_at, synced_at
                )
                VALUES (?, 'boost', ?, ?, ?)
                """,
                [rid, idx, now + timedelta(days=5), now],
            )
        store.connection.execute(
            """
            INSERT INTO wfs_recipes (id, title, schema_org_json, content_hash, synced_at)
            VALUES ('r11', 'Reserve Soup', '{}', 'h', ?)
            """,
            [now],
        )
        store.connection.execute(
            """
            INSERT INTO reserve_queue (recipe_id, reserve_rank, round_id, rationale, created_at)
            VALUES ('r11', 1, 'rnd-0', 'Backup', ?)
            """,
            [now],
        )
        store.connection.execute("UPDATE wfs_recipes SET rotation_human_off = TRUE WHERE id = 'r3'")

        action, _ = decide_t4_action(store, now=now)
        assert action == "RESERVE_REPAIR"

    result = run_tick(cfg, now=now, offline_deterministic=True)
    assert result.t4_action == "RESERVE_REPAIR"
    assert len(result.boosts) == 10
    assert "r3" not in {b.recipe_id for b in result.boosts}
    assert "r11" in {b.recipe_id for b in result.boosts}
    assert [b.priority for b in result.boosts] == list(range(1, 11))


def test_preview_markdown_en_and_fr(tmp_path: Path) -> None:
    cfg = DietitianConfig(
        wfs_mcp_url="http://localhost:9001/mcp",
        hearth_secret="s",
        agent_id="dietitian.canadian-food-guide",
        db_path=tmp_path / "dietitian.duckdb",
        auth_mode="offline_stub",
    )
    preview = run_preview(cfg, what_if_nudge="sheet pan fish", offline_deterministic=True)
    assert "Family Preview" in render_preview_markdown(preview, language="en")
    assert "Aperçu familial" in render_preview_markdown(preview, language="fr")


def test_heartbeat_loop_exits_cleanly_on_stop_event(tmp_path: Path) -> None:
    async def _run() -> None:
        cfg = DietitianConfig(
            wfs_mcp_url="http://localhost:9001/mcp",
            hearth_secret="s",
            agent_id="dietitian.canadian-food-guide",
            db_path=tmp_path / "dietitian.duckdb",
            auth_mode="offline_stub",
        )
        state = SimpleNamespace(config=cfg, op_lock=asyncio.Lock())
        stop = asyncio.Event()
        task = asyncio.create_task(heartbeat_loop(state, stop))
        await asyncio.sleep(0.05)
        stop.set()
        await asyncio.wait_for(task, timeout=2.0)

    asyncio.run(_run())

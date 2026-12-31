from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from pathlib import Path

from canadian_food_guide.db.store import DietitianStore
from canadian_food_guide.sync.attribution import (
    compute_impact_analytics,
    reconcile_outcomes_and_backoff,
    reset_recipe_backoff,
)


def _seed_round(
    store: DietitianStore,
    round_id: str,
    created_at: datetime,
    *,
    applied: bool = True,
) -> None:
    store.connection.execute(
        """
        INSERT INTO suggestion_rounds (
            round_id, created_at, trigger_kind, t4_action, llm_mode, model_id,
            applied_to_mcp, window_context_json, gap_digest_json,
            guardrail_audit_json, balance_report_json, frozen_eval_snapshot_json
        ) VALUES (?, ?, 'scheduled', 'refresh', 'offline', 'stub', ?, '{}', '[]', '{}', '{}', '{}')
        """,
        [round_id, created_at, applied],
    )


def _seed_item(
    store: DietitianStore,
    round_id: str,
    recipe_id: str,
    *,
    slot_kind: str = "active_boost",
    priority: int = 1,
    pre_nudge_rank: int | None = None,
    nudge_elevated: bool = False,
    published_at: datetime,
    expires_at: datetime,
) -> None:
    store.connection.execute(
        """
        INSERT INTO suggestion_round_items (
            round_id, recipe_id, slot_kind, priority, pre_nudge_mmr_rank,
            nudge_elevated, published_at, expires_at, rationale
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'test')
        """,
        [
            round_id,
            recipe_id,
            slot_kind,
            priority,
            pre_nudge_rank,
            nudge_elevated,
            published_at,
            expires_at,
        ],
    )


def _seed_day(
    store: DietitianStore,
    plan_date: date,
    status: str,
    dishes: list[tuple[str, str]],
) -> None:
    store.connection.execute(
        "INSERT INTO wfs_meal_plan_days (plan_date, week_start_date, status, synced_at) "
        "VALUES (?, ?, ?, ?)",
        [plan_date, plan_date, status, datetime.now(UTC)],
    )
    for pos, (rid, role) in enumerate(dishes):
        store.connection.execute(
            "INSERT INTO wfs_meal_plan_dishes (plan_date, position, recipe_id, role) "
            "VALUES (?, ?, ?, ?)",
            [plan_date, pos, rid, role],
        )


def test_attribution_outcomes_and_backoff_lifecycle(tmp_path: Path) -> None:
    t0 = datetime(2026, 12, 1, 12, 0, tzinfo=UTC)
    now = t0 + timedelta(days=10)
    with DietitianStore(tmp_path / "attr.duckdb") as store:
        _seed_round(store, "rnd-1", t0, applied=True)
        _seed_round(store, "rnd-unapplied", t0, applied=False)
        _seed_item(
            store,
            "rnd-1",
            "r-cooked",
            priority=1,
            published_at=t0,
            expires_at=t0 + timedelta(days=7),
        )
        _seed_item(
            store,
            "rnd-1",
            "r-upcoming",
            priority=2,
            published_at=t0,
            expires_at=t0 + timedelta(days=7),
        )
        _seed_item(
            store, "rnd-1", "r-swap", priority=3, published_at=t0, expires_at=t0 + timedelta(days=7)
        )
        _seed_item(
            store,
            "rnd-1",
            "r-expire",
            priority=4,
            published_at=t0,
            expires_at=t0 + timedelta(days=5),
        )
        _seed_item(
            store,
            "rnd-1",
            "r-reserve",
            slot_kind="reserve",
            priority=1,
            published_at=t0,
            expires_at=t0 + timedelta(days=5),
        )
        _seed_item(
            store,
            "rnd-unapplied",
            "r-expire",
            priority=1,
            published_at=t0,
            expires_at=t0 + timedelta(days=5),
        )

        store.connection.execute(
            "INSERT INTO wfs_historical_interest (recipe_id, is_current_match, synced_at) "
            "VALUES ('r-cooked', TRUE, ?)",
            [now],
        )
        _seed_day(store, date(2026, 12, 3), "Cooked", [("r-cooked", "main")])
        _seed_day(store, date(2026, 12, 12), "Planned", [("r-upcoming", "main")])
        _seed_day(store, date(2026, 12, 4), "Planned", [("r-swap", "main")])

        # Pre-seed backoff for r-expire at 2 so this round triggers 28-day cooldown.
        store.connection.execute(
            "INSERT INTO recipe_backoff VALUES ('r-expire', 2, 'rnd-0', NULL, ?)", [t0]
        )

        s1 = reconcile_outcomes_and_backoff(store, backoff_threshold=3, now=now)
        assert s1.items_checked == 4
        assert s1.newly_matched == 1
        assert s1.newly_planned == 3
        assert s1.newly_cooked == 1
        assert s1.newly_expired == 1
        assert s1.backoff_incremented == 1

        bo = store.connection.execute(
            "SELECT times_boosted_without_selection, cooldown_until "
            "FROM recipe_backoff WHERE recipe_id = 'r-expire'"
        ).fetchone()
        assert bo[0] == 3
        assert bo[1] is not None

        # Re-running is idempotent and does not double-increment backoff.
        s2 = reconcile_outcomes_and_backoff(store, backoff_threshold=3, now=now)
        assert s2.backoff_incremented == 0

        # Now remove r-swap from meal plan -> planned_then_swapped.
        store.connection.execute(
            "DELETE FROM wfs_meal_plan_dishes WHERE recipe_id = 'r-swap'"
        )
        s3 = reconcile_outcomes_and_backoff(store, backoff_threshold=3, now=now)
        assert s3.newly_swapped == 1
        status_swap = store.connection.execute(
            "SELECT outcome_status FROM suggestion_round_items "
            "WHERE round_id = 'rnd-1' AND recipe_id = 'r-swap'"
        ).fetchone()[0]
        assert status_swap == "planned_then_swapped"

        # Manual reset clears cooldown.
        reset_resp = reset_recipe_backoff(store, "r-expire")
        assert reset_resp.times_boosted_without_selection == 0
        assert reset_resp.cooldown_until is None


def test_impact_analytics_funnels_and_nutritional_lift(tmp_path: Path) -> None:
    now = datetime.now(UTC)
    with DietitianStore(tmp_path / "impact.duckdb") as store:
        _seed_round(store, "rnd-a", now - timedelta(days=2), applied=True)
        _seed_item(
            store,
            "rnd-a",
            "r-auto",
            priority=1,
            pre_nudge_rank=1,
            nudge_elevated=False,
            published_at=now - timedelta(days=2),
            expires_at=now + timedelta(days=5),
        )
        _seed_item(
            store,
            "rnd-a",
            "r-nudge",
            priority=2,
            pre_nudge_rank=7,
            nudge_elevated=True,
            published_at=now - timedelta(days=2),
            expires_at=now + timedelta(days=5),
        )
        store.connection.execute(
            "UPDATE suggestion_round_items SET outcome_status = 'cooked', first_planned_at = ? "
            "WHERE recipe_id = 'r-auto'",
            [now],
        )
        store.connection.execute(
            "UPDATE suggestion_round_items SET matched_at = ?, first_planned_at = ? "
            "WHERE recipe_id = 'r-nudge'",
            [now, now],
        )
        for rid, vf, fib, sod, sat in (
            ("r-auto", 0.6, 12.0, 400.0, 2.0),
            ("r-organic", 0.2, 4.0, 900.0, 8.0),
        ):
            store.connection.execute(
                "INSERT INTO recipe_cfg_features (recipe_id, content_hash, protein_family, "
                "self_balance_tier, vf_share, effective_fibre_g, effective_sodium_mg, "
                "effective_sat_trans_g, enriched_at) "
                "VALUES (?, 'h', 'plant', 'balanced', ?, ?, ?, ?, ?)",
                [rid, vf, fib, sod, sat, now],
            )
        _seed_day(
            store,
            now.date() - timedelta(days=1),
            "Cooked",
            [("r-auto", "main"), ("r-organic", "side")],
        )

        analytics = compute_impact_analytics(store, weeks=12)
        assert analytics.autonomous.suggested == 1
        assert analytics.autonomous.cooked == 1
        assert analytics.autonomous.avg_rank_lift == 0.0
        assert analytics.nudged.suggested == 1
        assert analytics.nudged.matched == 1
        assert analytics.nudged.planned == 1
        assert analytics.nudged.avg_rank_lift == 5.0
        assert len(analytics.priority_curve) == 10
        assert analytics.priority_curve[0].priority == 1
        assert analytics.priority_curve[0].cooked == 1
        assert analytics.nutritional_lift.agent_cooked_count == 1
        assert analytics.nutritional_lift.organic_cooked_count == 1
        assert analytics.nutritional_lift.agent_avg_vf_share == 0.6
        assert analytics.nutritional_lift.organic_avg_vf_share == 0.2

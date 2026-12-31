from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from typing import Any

from canadian_food_guide.curation.schemas import (
    AttributionSummary,
    BackoffResetResponse,
    ImpactAnalyticsResponse,
    ImpactFunnelBucket,
    NutritionalLiftSummary,
    PriorityHitSlot,
)
from canadian_food_guide.db.store import DietitianStore


def _as_utc(value: Any) -> datetime | None:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=UTC)
    return datetime.fromisoformat(str(value).replace("Z", "+00:00"))


def _reset_backoff(store: DietitianStore, recipe_id: str, now: datetime) -> bool:
    row = store.connection.execute(
        "SELECT times_boosted_without_selection, cooldown_until "
        "FROM recipe_backoff WHERE recipe_id = ?",
        [recipe_id],
    ).fetchone()
    changed = bool(row and (row[0] != 0 or row[1] is not None))
    store.connection.execute(
        "INSERT INTO recipe_backoff VALUES (?, 0, NULL, NULL, ?) "
        "ON CONFLICT (recipe_id) DO UPDATE SET times_boosted_without_selection = 0, "
        "cooldown_until = NULL, updated_at = excluded.updated_at",
        [recipe_id, now],
    )
    return changed


def _increment_backoff(
    store: DietitianStore, recipe_id: str, round_id: str, threshold: int, now: datetime
) -> bool:
    row = store.connection.execute(
        "SELECT times_boosted_without_selection, last_boosted_round_id "
        "FROM recipe_backoff WHERE recipe_id = ?",
        [recipe_id],
    ).fetchone()
    if row and row[1] == round_id:
        return False
    next_count = (int(row[0]) if row else 0) + 1
    cooldown = (now + timedelta(days=28)) if next_count >= threshold else None
    store.connection.execute(
        "INSERT INTO recipe_backoff VALUES (?, ?, ?, ?, ?) "
        "ON CONFLICT (recipe_id) DO UPDATE SET "
        "times_boosted_without_selection = excluded.times_boosted_without_selection, "
        "last_boosted_round_id = excluded.last_boosted_round_id, "
        "cooldown_until = excluded.cooldown_until, updated_at = excluded.updated_at",
        [recipe_id, next_count, round_id, cooldown, now],
    )
    return True


def reconcile_outcomes_and_backoff(
    store: DietitianStore, *, backoff_threshold: int = 3, now: datetime | None = None
) -> AttributionSummary:
    stamp, conn = now or datetime.now(UTC), store.connection
    rows = conn.execute(
        "SELECT i.round_id, i.recipe_id, "
        "COALESCE(CAST(i.published_at AS DATE), CAST(r.created_at AS DATE)), "
        "i.expires_at, i.matched_at, i.first_planned_at, i.planned_date, "
        "i.planned_role, i.cooked_at, i.cooked_date, i.outcome_status "
        "FROM suggestion_round_items i JOIN suggestion_rounds r ON r.round_id = i.round_id "
        "WHERE i.slot_kind IN ('boost', 'active_boost') AND r.applied_to_mcp = TRUE"
    ).fetchall()
    summary = AttributionSummary(items_checked=len(rows))
    for (
        round_id, recipe_id, round_date, expires_at, matched_at,
        first_planned_at, planned_date, planned_role, cooked_at, cooked_date, outcome_status,
    ) in rows:
        if matched_at is None and conn.execute(
            "SELECT 1 FROM wfs_historical_interest WHERE recipe_id = ? AND is_current_match = TRUE",
            [recipe_id],
        ).fetchone():
            matched_at = stamp
            summary.newly_matched += 1
        dishes = conn.execute(
            "SELECT d.plan_date, d.role, dy.status FROM wfs_meal_plan_dishes d "
            "JOIN wfs_meal_plan_days dy ON dy.plan_date = d.plan_date "
            "WHERE d.recipe_id = ? AND d.plan_date >= ? ORDER BY d.plan_date ASC",
            [recipe_id, round_date - timedelta(days=1)],
        ).fetchall()
        if first_planned_at is None and dishes:
            first_planned_at, (planned_date, planned_role, _) = stamp, dishes[0]
            summary.newly_planned += 1
        cooked_dish = next((d for d in dishes if d[2] == "Cooked"), None)
        lc_row = conn.execute(
            "SELECT last_cooked_date FROM wfs_recipes WHERE id = ?", [recipe_id]
        ).fetchone()
        last_cooked: date | None = lc_row[0] if lc_row else None
        is_cooked = cooked_dish is not None or (
            last_cooked is not None and last_cooked >= round_date
        )
        new_status = outcome_status
        if is_cooked:
            if outcome_status != "cooked":
                summary.newly_cooked += 1
                cooked_at = cooked_at or stamp
                cooked_date = cooked_dish[0] if cooked_dish else last_cooked
            new_status = "cooked"
            if _reset_backoff(store, recipe_id, stamp):
                summary.backoff_reset += 1
        elif first_planned_at is not None:
            match_plan = next((d for d in dishes if d[0] == planned_date), None)
            if match_plan is None or match_plan[2] == "Skipped":
                summary.newly_swapped += int(outcome_status != "planned_then_swapped")
                new_status = "planned_then_swapped"
                if _reset_backoff(store, recipe_id, stamp):
                    summary.backoff_reset += 1
            else:
                new_status = "planned_upcoming"
        elif (exp_dt := _as_utc(expires_at)) is not None and exp_dt <= stamp:
            summary.newly_expired += int(outcome_status != "expired_unselected")
            new_status = "expired_unselected"
            if _increment_backoff(store, recipe_id, round_id, backoff_threshold, stamp):
                summary.backoff_incremented += 1
        conn.execute(
            "UPDATE suggestion_round_items SET matched_at=?, first_planned_at=?, planned_date=?, "
            "planned_role=?, cooked_at=?, cooked_date=?, outcome_status=? "
            "WHERE round_id=? AND recipe_id=?",
            [matched_at, first_planned_at, planned_date, planned_role,
             cooked_at, cooked_date, new_status, round_id, recipe_id],
        )
    return summary


def _build_bucket(rows: list[tuple[Any, ...]]) -> ImpactFunnelBucket:
    lifts = [float(r[3] - r[4]) for r in rows if r[3] is not None and r[4] is not None]
    return ImpactFunnelBucket(
        suggested=len(rows),
        matched=sum(1 for r in rows if r[1] is not None),
        planned=sum(1 for r in rows if r[2] is not None),
        cooked=sum(1 for r in rows if r[0] == "cooked"),
        planned_then_swapped=sum(1 for r in rows if r[0] == "planned_then_swapped"),
        expired_unselected=sum(1 for r in rows if r[0] == "expired_unselected"),
        avg_rank_lift=(sum(lifts) / len(lifts)) if lifts else None,
    )


def compute_impact_analytics(store: DietitianStore, *, weeks: int = 12) -> ImpactAnalyticsResponse:
    cutoff, conn = datetime.now(UTC) - timedelta(weeks=weeks), store.connection
    items = conn.execute(
        "SELECT i.outcome_status, i.matched_at, i.first_planned_at, "
        "i.pre_nudge_mmr_rank, i.priority, i.nudge_elevated "
        "FROM suggestion_round_items i JOIN suggestion_rounds r ON r.round_id = i.round_id "
        "WHERE i.slot_kind IN ('boost', 'active_boost') "
        "AND r.trigger_kind NOT IN ('preview', 'preview_dry_run') AND r.created_at >= ?",
        [cutoff],
    ).fetchall()
    curve = [
        PriorityHitSlot(
            priority=slot,
            suggested=sum(1 for r in items if r[4] == slot),
            planned=sum(1 for r in items if r[4] == slot and r[2] is not None),
            cooked=sum(1 for r in items if r[4] == slot and r[0] == "cooked"),
        )
        for slot in range(1, 11)
    ]
    agent_ids = {
        r[0]
        for r in conn.execute(
            "SELECT DISTINCT i.recipe_id FROM suggestion_round_items i "
            "JOIN suggestion_rounds r ON r.round_id = i.round_id "
            "WHERE i.slot_kind IN ('boost', 'active_boost') "
            "AND r.trigger_kind NOT IN ('preview', 'preview_dry_run') "
            "AND i.outcome_status = 'cooked' AND r.created_at >= ?",
            [cutoff],
        ).fetchall()
    }
    cooked_rows = conn.execute(
        "SELECT d.recipe_id, f.vf_share, f.effective_fibre_g, f.effective_sodium_mg, "
        "f.effective_sat_trans_g FROM wfs_meal_plan_dishes d "
        "JOIN wfs_meal_plan_days dy ON dy.plan_date = d.plan_date "
        "JOIN recipe_cfg_features f ON f.recipe_id = d.recipe_id "
        "WHERE dy.status = 'Cooked' AND d.plan_date >= ?",
        [cutoff.date()],
    ).fetchall()
    a_rows = [r for r in cooked_rows if r[0] in agent_ids]
    o_rows = [r for r in cooked_rows if r[0] not in agent_ids]

    def _avg(data: list[tuple[Any, ...]], idx: int) -> float | None:
        return (sum(float(r[idx]) for r in data) / len(data)) if data else None

    return ImpactAnalyticsResponse(
        weeks=weeks,
        autonomous=_build_bucket([r for r in items if not r[5]]),
        nudged=_build_bucket([r for r in items if r[5]]),
        priority_curve=curve,
        nutritional_lift=NutritionalLiftSummary(
            agent_cooked_count=len(a_rows), organic_cooked_count=len(o_rows),
            agent_avg_vf_share=_avg(a_rows, 1), organic_avg_vf_share=_avg(o_rows, 1),
            agent_avg_fibre_g=_avg(a_rows, 2), organic_avg_fibre_g=_avg(o_rows, 2),
            agent_avg_sodium_mg=_avg(a_rows, 3), organic_avg_sodium_mg=_avg(o_rows, 3),
            agent_avg_sat_trans_g=_avg(a_rows, 4), organic_avg_sat_trans_g=_avg(o_rows, 4),
        ),
    )


def reset_recipe_backoff(store: DietitianStore, recipe_id: str) -> BackoffResetResponse:
    _reset_backoff(store, recipe_id, datetime.now(UTC))
    return BackoffResetResponse(
        recipe_id=recipe_id, times_boosted_without_selection=0, cooldown_until=None
    )

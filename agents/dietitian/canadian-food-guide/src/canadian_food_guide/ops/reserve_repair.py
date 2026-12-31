from __future__ import annotations

import json
from datetime import datetime, timedelta
from typing import Any

from canadian_food_guide.config import DietitianConfig
from canadian_food_guide.curation.round_store import TTL_SECONDS, publish_suggestions_and_prune
from canadian_food_guide.curation.schemas import RoundDetail, RoundItemDetail
from canadian_food_guide.db.store import DietitianStore


def find_reserve_repair_candidate(store: DietitianStore) -> tuple[str | None, str | None]:
    stale = store.connection.execute(
        "SELECT DISTINCT s.recipe_id FROM wfs_active_suggestions s "
        "LEFT JOIN wfs_recipes r ON r.id=s.recipe_id "
        "LEFT JOIN wfs_meal_plan_dishes d ON d.recipe_id=s.recipe_id "
        "LEFT JOIN wfs_meal_plan_days dy ON dy.plan_date=d.plan_date "
        "LEFT JOIN wfs_meal_plan_weeks w ON w.week_start_date=dy.week_start_date "
        "WHERE s.intent='boost' AND (COALESCE(r.rotation_human_off,FALSE) "
        "OR (w.week_offset BETWEEN 0 AND 2)) ORDER BY s.recipe_id"
    ).fetchall()
    if len(stale) != 1:
        return None, None
    rep = store.connection.execute(
        "SELECT q.recipe_id FROM reserve_queue q LEFT JOIN wfs_recipes r ON r.id=q.recipe_id "
        "LEFT JOIN wfs_active_suggestions s ON s.recipe_id=q.recipe_id "
        "LEFT JOIN (SELECT DISTINCT d.recipe_id FROM wfs_meal_plan_dishes d "
        "JOIN wfs_meal_plan_days dy ON dy.plan_date=d.plan_date "
        "JOIN wfs_meal_plan_weeks w ON w.week_start_date=dy.week_start_date "
        "WHERE w.week_offset BETWEEN 0 AND 2) p ON p.recipe_id=q.recipe_id "
        "WHERE s.recipe_id IS NULL AND p.recipe_id IS NULL "
        "AND NOT COALESCE(r.rotation_human_off,FALSE) ORDER BY q.reserve_rank LIMIT 1"
    ).fetchone()
    return (str(stale[0][0]), str(rep[0])) if rep else (None, None)


def execute_reserve_repair(
    store: DietitianStore,
    config: DietitianConfig,
    *,
    stale_id: str,
    replacement_id: str,
    now: datetime,
    trigger_kind: str,
    mcp_client: Any,
    apply_live: bool,
    detail_factory: Any,
    plan_fingerprint_key: str,
) -> RoundDetail:
    conn = store.connection
    rows = conn.execute(
        "SELECT s.recipe_id, COALESCE(r.title, s.recipe_id), s.expires_at "
        "FROM wfs_active_suggestions s LEFT JOIN wfs_recipes r ON r.id = s.recipe_id "
        "WHERE s.intent = 'boost' AND s.recipe_id != ? "
        "ORDER BY COALESCE(s.priority, 999) ASC, s.recipe_id ASC",
        [stale_id],
    ).fetchall()
    rep = conn.execute(
        "SELECT COALESCE(title, id) FROM wfs_recipes WHERE id = ?", [replacement_id]
    ).fetchone()
    combined = [(str(r[0]), str(r[1]), r[2]) for r in rows[:9]] + [
        (replacement_id, str(rep[0]) if rep else replacement_id, now + timedelta(days=5))
    ]
    applied = False
    if apply_live:
        from canadian_food_guide.mcp_client import build_wfs_mcp_client

        client = mcp_client if mcp_client is not None else build_wfs_mcp_client(config)
        publish_suggestions_and_prune(
            client,
            items=[
                {"recipeId": r, "intent": "boost", "priority": i}
                for i, (r, _, _) in enumerate(combined, 1)
            ],
            stale_ids=[stale_id],
            ttl_seconds=TTL_SECONDS,
            secret=config.hearth_secret,
        )
        applied = True
    conn.execute("DELETE FROM wfs_active_suggestions WHERE recipe_id = ?", [stale_id])
    conn.execute("DELETE FROM reserve_queue WHERE recipe_id = ?", [replacement_id])
    boosts = []
    for idx, (rid, title, exp_at) in enumerate(combined, start=1):
        conn.execute(
            "INSERT INTO wfs_active_suggestions (recipe_id, intent, priority, expires_at, "
            "synced_at) VALUES (?, 'boost', ?, ?, ?) ON CONFLICT (recipe_id) DO UPDATE SET "
            "priority=excluded.priority, expires_at=excluded.expires_at, "
            "synced_at=excluded.synced_at",
            [rid, idx, exp_at, now],
        )
        boosts.append(
            RoundItemDetail(
                recipe_id=rid,
                title=title,
                slot_kind="boost",
                priority=idx,
                rationale="reserve_promotion" if rid == replacement_id else "preserved_boost",
            )
        )
    detail: RoundDetail = detail_factory(
        store,
        trigger_kind=trigger_kind,
        action="RESERVE_REPAIR",
        reason=f"replace:{stale_id}:{replacement_id}",
        now=now,
        llm_mode="deterministic_repair",
        boosts=boosts,
        applied_to_mcp=applied,
    )
    conn.execute(
        "INSERT INTO suggestion_rounds VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        [
            detail.round_id,
            now,
            trigger_kind,
            detail.t4_action,
            detail.llm_mode,
            detail.model_id,
            applied,
            detail.target_week_start,
            store.get_meta(plan_fingerprint_key),
            detail.window_context.model_dump_json(),
            "[]",
            json.dumps(detail.guardrail_audit),
            detail.balance_report.model_dump_json(),
            "{}",
        ],
    )
    conn.executemany(
        "INSERT INTO suggestion_round_items (round_id, recipe_id, slot_kind, priority, "
        "nudge_elevated, published_at, expires_at, rationale, outcome_status) "
        "VALUES (?,?, 'boost',?, FALSE,?,?,?, 'pending')",
        [
            (
                detail.round_id,
                b.recipe_id,
                b.priority,
                now if applied else None,
                exp_at if applied else None,
                b.rationale,
            )
            for b, (_, _, exp_at) in zip(boosts, combined, strict=True)
        ],
    )
    return detail

from __future__ import annotations

import json
from collections.abc import Mapping, Sequence
from datetime import datetime, timedelta
from typing import Any

from canadian_food_guide.config import DietitianConfig
from canadian_food_guide.curation.schemas import (
    CombinatorialBalanceReport,
    CurationOutput,
    FrozenEvalSnapshot,
    NudgeItem,
    RoundItemDetail,
)
from canadian_food_guide.db.store import DietitianStore
from canadian_food_guide.enrichment.nudges import score_nudge_affinity

TTL_SECONDS = 604800


def publish_suggestions_and_prune(
    client: Any,
    *,
    items: Sequence[Mapping[str, Any]],
    stale_ids: Sequence[str],
    ttl_seconds: int = TTL_SECONDS,
    secret: str = "",
) -> None:
    """Publish boost items (with per-item ttlSeconds) then prune stale IDs."""
    mcp_items = [{**dict(item), "ttlSeconds": ttl_seconds} for item in items]
    if hasattr(client, "set_suggestions"):
        try:
            client.set_suggestions(items=mcp_items, ttlSeconds=ttl_seconds)
        except TypeError:
            client.set_suggestions(mcp_items)
        if stale_ids and hasattr(client, "remove_suggestions"):
            try:
                client.remove_suggestions(recipeIds=list(stale_ids))
            except TypeError:
                client.remove_suggestions(list(stale_ids))
        return

    from canadian_food_guide import mcp_client as mcp_mod

    with client:
        mcp_mod.set_suggestions(client, mcp_items, secret=secret)
        if stale_ids:
            mcp_mod.remove_suggestions(client, list(stale_ids), secret=secret)


def publish_live_mcp(
    store: DietitianStore,
    config: DietitianConfig,
    mcp_client: Any,
    boosts: list[RoundItemDetail],
    stamp: datetime,
) -> list[str]:
    client = mcp_client
    if client is None:
        from canadian_food_guide.mcp_client import build_wfs_mcp_client

        client = build_wfs_mcp_client(config)
    items = [{"recipeId": b.recipe_id, "intent": "boost", "priority": b.priority} for b in boosts]
    prior_rows = store.connection.execute(
        "SELECT recipe_id FROM wfs_active_suggestions"
    ).fetchall()
    stale_ids = sorted({str(r[0]) for r in prior_rows} - {b.recipe_id for b in boosts})
    publish_suggestions_and_prune(
        client, items=items, stale_ids=stale_ids, ttl_seconds=TTL_SECONDS,
        secret=config.hearth_secret,
    )
    expires_at = stamp + timedelta(seconds=TTL_SECONDS)
    store.connection.execute("DELETE FROM wfs_active_suggestions")
    for b in boosts:
        store.connection.execute(
            "INSERT INTO wfs_active_suggestions "
            "(recipe_id, intent, priority, expires_at, synced_at) VALUES (?, 'boost', ?, ?, ?)",
            [b.recipe_id, b.priority, expires_at, stamp],
        )
    return stale_ids


def persist_round(
    store: DietitianStore,
    *,
    round_id: str,
    stamp: datetime,
    trigger_kind: str,
    t4_action: str,
    llm_mode: str,
    model_id: str,
    applied: bool,
    snapshot: FrozenEvalSnapshot,
    curation_output: CurationOutput,
    audit: dict[str, Any],
    report: CombinatorialBalanceReport,
    boosts: list[RoundItemDetail],
    reserves: list[RoundItemDetail],
    nudge_items: list[NudgeItem] | None,
) -> list[str]:
    conn = store.connection
    fingerprint = store.get_meta("plan_state_fingerprint")
    published_at = stamp if applied else None
    expires_at = (stamp + timedelta(seconds=TTL_SECONDS)) if applied else None
    conn.execute(
        """
        INSERT INTO suggestion_rounds (
            round_id, created_at, trigger_kind, t4_action, llm_mode, model_id,
            applied_to_mcp, target_week_start, plan_state_fingerprint,
            window_context_json, gap_digest_json, guardrail_audit_json,
            balance_report_json, frozen_eval_snapshot_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        [
            round_id, stamp, trigger_kind, t4_action, llm_mode, model_id,
            applied, snapshot.target_week_start, fingerprint,
            snapshot.window_context.model_dump_json(),
            json.dumps([g.model_dump(mode="json") for g in curation_output.gap_digest]),
            json.dumps(audit), report.model_dump_json(), snapshot.model_dump_json(),
        ],
    )
    for item in [*boosts, *reserves]:
        is_boost = item.slot_kind == "boost"
        conn.execute(
            """
            INSERT INTO suggestion_round_items (
                round_id, recipe_id, slot_kind, priority, pre_nudge_mmr_rank,
                nudge_elevated, published_at, expires_at, rationale, outcome_status
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')
            """,
            [
                round_id, item.recipe_id, item.slot_kind, item.priority,
                item.pre_nudge_mmr_rank, item.nudge_elevated,
                published_at if is_boost else None,
                expires_at if is_boost else None,
                item.rationale,
            ],
        )
    conn.execute("DELETE FROM reserve_queue")
    for item in reserves:
        conn.execute(
            "INSERT INTO reserve_queue (recipe_id, reserve_rank, round_id, rationale, created_at) "
            "VALUES (?, ?, ?, ?, ?)",
            [item.recipe_id, item.priority, round_id, item.rationale, stamp],
        )
    applied_nudges: list[str] = []
    if nudge_items:
        boost_ids = {b.recipe_id for b in boosts}
        for nudge in nudge_items:
            applied_nudges.append(nudge.nudge_id)
            matched = sum(1 for c in snapshot.candidates if score_nudge_affinity(c, [nudge]) > 0)
            elevated = sum(
                1 for c in snapshot.candidates
                if c.recipe_id in boost_ids and c.nudge_elevated
                and score_nudge_affinity(c, [nudge]) > 0
            )
            conn.execute(
                "INSERT INTO suggestion_round_nudges "
                "(round_id, nudge_id, matched_candidate_count, elevated_pick_count) "
                "VALUES (?, ?, ?, ?)",
                [round_id, nudge.nudge_id, matched, elevated],
            )
            if nudge.scope == "next_round":
                conn.execute(
                    "UPDATE operator_nudges SET status = 'consumed' WHERE nudge_id = ?",
                    [nudge.nudge_id],
                )
    return applied_nudges


def update_round_audit(store: DietitianStore, round_id: str, audit: dict[str, Any]) -> None:
    store.connection.execute(
        "UPDATE suggestion_rounds SET guardrail_audit_json = ? WHERE round_id = ?",
        [json.dumps(audit), round_id],
    )

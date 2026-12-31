from __future__ import annotations

import asyncio
from collections.abc import Sequence
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import uuid4
from zoneinfo import ZoneInfo

from canadian_food_guide.config import DEFAULT_HEARTBEAT_TIMES, DietitianConfig
from canadian_food_guide.curation.schemas import (
    CombinatorialBalanceReport,
    RoundDetail,
    RoundItemDetail,
    UpcomingWindowContext,
)
from canadian_food_guide.db.store import META_PAUSED, DietitianStore
from canadian_food_guide.ops.reserve_repair import (
    execute_reserve_repair,
    find_reserve_repair_candidate,
)

META_PLAN_FINGERPRINT = "plan_state_fingerprint"


def _utc(dt: datetime | None = None) -> datetime:
    if dt is None:
        return datetime.now(UTC)
    return dt if dt.tzinfo is not None else dt.replace(tzinfo=UTC)


def compute_next_heartbeat(
    now: datetime, tz_name: str, heartbeat_times: Sequence[str] = DEFAULT_HEARTBEAT_TIMES
) -> datetime:
    """Compute the next local-timezone heartbeat strictly after ``now``."""
    tz = ZoneInfo(tz_name)
    local_now = _utc(now).astimezone(tz)
    slots = sorted(
        (int(p.split(":")[0]), int(p.split(":")[1]))
        for p in (heartbeat_times or DEFAULT_HEARTBEAT_TIMES)
    )
    for hour, minute in slots:
        cand = local_now.replace(hour=hour, minute=minute, second=0, microsecond=0)
        if cand > local_now:
            return cand
    d = local_now.date() + timedelta(days=1)
    return datetime(d.year, d.month, d.day, slots[0][0], slots[0][1], tzinfo=tz)


def has_voting_open(store: DietitianStore) -> bool:
    row = store.connection.execute(
        "SELECT COUNT(*) FROM wfs_meal_plan_weeks WHERE week_offset >= 0 AND status = 'VotingOpen'"
    ).fetchone()
    return bool(row and int(row[0]) > 0)


def decide_t4_action(
    store: DietitianStore,
    *,
    now: datetime,
    override_voting_freeze: bool = False,
    force_refresh: bool = False,
) -> tuple[str, str]:
    """Return ``(action, reason)`` for the T4 deterministic gatekeeper."""
    now_utc = _utc(now)
    if (store.get_meta(META_PAUSED) or "false").lower() == "true" and not force_refresh:
        return "PAUSED", "agent_paused"
    if has_voting_open(store) and not override_voting_freeze:
        return "VOTING_OPEN_FREEZE", "voting_open_week_active"
    if force_refresh:
        return "FULL_REFRESH", "force_refresh_requested"
    n = store.connection.execute(
        "SELECT COUNT(*) FROM operator_nudges WHERE status = 'queued'"
    ).fetchone()
    if n and int(n[0]) > 0:
        return "FULL_REFRESH", "queued_nudges_present"
    last = store.connection.execute(
        "SELECT round_id, plan_state_fingerprint FROM suggestion_rounds "
        "WHERE trigger_kind NOT IN ('preview', 'preview_dry_run') ORDER BY created_at DESC LIMIT 1"
    ).fetchone()
    if not last:
        return "FULL_REFRESH", "no_prior_round"
    me = store.connection.execute(
        "SELECT MIN(expires_at) FROM wfs_active_suggestions WHERE intent = 'boost'"
    ).fetchone()
    if me and me[0] is not None and _utc(me[0]) < now_utc + timedelta(hours=36):
        return "FULL_REFRESH", "active_boost_expiring_within_36h"
    cur_fp, last_fp = store.get_meta(META_PLAN_FINGERPRINT), str(last[1]) if last[1] else None
    if cur_fp and last_fp and cur_fp != last_fp:
        return "FULL_REFRESH", "plan_state_fingerprint_changed"
    sid, rid = find_reserve_repair_candidate(store)
    return (
        ("RESERVE_REPAIR", f"replace:{sid}:{rid}")
        if (sid and rid)
        else ("NO_OP", "state_fresh_no_trigger")
    )


def _round_detail(
    store: DietitianStore,
    *,
    trigger_kind: str,
    action: str,
    reason: str,
    now: datetime,
    llm_mode: str = "deterministic_gate",
    model_id: str = "none",
    boosts: list[RoundItemDetail] | None = None,
    applied_to_mcp: bool = False,
) -> RoundDetail:
    target = now.astimezone(UTC).date().isoformat()
    bal = CombinatorialBalanceReport(
        total_subsets=0,
        passing_subsets=0,
        pass_rate=0.0,
        median_vf_share=0.0,
        median_fibre_g=0.0,
        worst_p95_sat_trans_g=0.0,
        worst_p95_sodium_mg=0.0,
        distinct_cuisines=0,
        distinct_formats=0,
        distinct_protein_families=0,
        fish_plant_veg_count=0,
    )
    win = UpcomingWindowContext(
        target_week_start=target,
        open_weeknights=0,
        open_weekends=0,
        has_voting_open=has_voting_open(store),
    )
    return RoundDetail(
        round_id=f"rnd-{uuid4().hex[:12]}",
        created_at=now.astimezone(UTC).isoformat(),
        trigger_kind=trigger_kind,
        t4_action=action,
        llm_mode=llm_mode,
        model_id=model_id,
        applied_to_mcp=applied_to_mcp,
        target_week_start=target,
        boosts=boosts or [],
        reserves=[],
        window_context=win,
        gap_digest=[],
        guardrail_audit={"reason": reason},
        balance_report=bal,
        applied_nudge_ids=[],
    )


def run_tick(
    config: DietitianConfig,
    *,
    mcp_client: Any = None,
    model: Any = None,
    mode: str = "tick",
    apply_override: bool | None = None,
    override_voting_freeze: bool = False,
    offline_deterministic: bool = False,
    now: datetime | None = None,
) -> RoundDetail:
    """Execute one T4 scheduler tick using a short-lived DuckDB connection."""
    stamp = _utc(now)
    with DietitianStore(config.db_path) as store:
        settings = store.get_runtime_settings(config)
        apply_live = settings.apply_live if apply_override is None else apply_override
        action, reason = decide_t4_action(
            store,
            now=stamp,
            override_voting_freeze=override_voting_freeze,
            force_refresh=(mode == "force_refresh"),
        )
        if action in {"PAUSED", "NO_OP", "VOTING_OPEN_FREEZE"}:
            return _round_detail(store, trigger_kind=mode, action=action, reason=reason, now=stamp)
        if action == "RESERVE_REPAIR":
            _, stale_id, rep_id = reason.split(":", 2)
            return execute_reserve_repair(
                store,
                config,
                stale_id=stale_id,
                replacement_id=rep_id,
                now=stamp,
                trigger_kind=mode,
                mcp_client=mcp_client,
                apply_live=apply_live,
                detail_factory=_round_detail,
                plan_fingerprint_key=META_PLAN_FINGERPRINT,
            )
        from canadian_food_guide.ops.pipeline import run_curation_round

        return run_curation_round(
            store,
            config,
            mcp_client=mcp_client,
            model=model,
            trigger_kind=mode,
            apply_live=apply_live,
            offline_deterministic=offline_deterministic,
            now=stamp,
        )


async def heartbeat_loop(app_state: Any, stop_event: asyncio.Event) -> None:
    """Background loop waking on local-time T4 heartbeat slots under ``op_lock``."""
    while not stop_event.is_set():
        cfg: DietitianConfig = app_state.config
        now = datetime.now(UTC)
        next_wake = compute_next_heartbeat(now, cfg.timezone, cfg.heartbeat_times)
        delay = max(0.05, (next_wake.astimezone(UTC) - now).total_seconds())
        try:
            await asyncio.wait_for(stop_event.wait(), timeout=delay)
            return
        except TimeoutError:
            pass
        async with app_state.op_lock:
            await asyncio.to_thread(run_tick, cfg)

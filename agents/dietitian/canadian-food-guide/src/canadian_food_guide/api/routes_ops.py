from __future__ import annotations

import asyncio
from datetime import UTC, datetime
from typing import Any, Literal

from fastapi import APIRouter, HTTPException, Query, Request, status

from canadian_food_guide.curation.schemas import (
    AttributionSummary,
    HealthResponse,
    NudgeCreateRequest,
    NudgeItem,
    NudgeListResponse,
    PreviewRequest,
    PreviewResponse,
    RoundDetail,
    RuntimeSettings,
    SettingsPatchRequest,
    StatusResponse,
    SyncRequest,
    SyncResponse,
    SyncSummary,
    TriggerRunRequest,
)
from canadian_food_guide.db.store import DietitianStore
from canadian_food_guide.enrichment.nudges import (
    cancel_nudge as store_cancel_nudge,
)
from canadian_food_guide.enrichment.nudges import (
    create_nudge as store_create_nudge,
)
from canadian_food_guide.enrichment.nudges import (
    list_nudges as store_list_nudges,
)
from canadian_food_guide.family_profile import load_family_profile
from canadian_food_guide.ops.preview import run_preview
from canadian_food_guide.ops.scheduler import (
    META_PLAN_FINGERPRINT,
    compute_next_heartbeat,
    has_voting_open,
    run_tick,
)

public_router = APIRouter()
router = APIRouter()


def _safe_profile_summary(request: Request) -> dict[str, Any]:
    path = request.app.state.config.family_profile_path
    if path is None:
        return {"loaded": False}
    try:
        return load_family_profile(path).safe_summary()
    except Exception:
        return {"loaded": False, "error": "invalid_profile"}


@public_router.get("/healthz", response_model=HealthResponse)
async def healthz() -> HealthResponse:
    return HealthResponse(ok=True)


@router.get("/status", response_model=StatusResponse)
async def get_status(request: Request) -> StatusResponse:
    cfg = request.app.state.config
    profile_summary = _safe_profile_summary(request)

    def _read() -> StatusResponse:
        with DietitianStore(cfg.db_path) as store:
            settings = store.get_runtime_settings(cfg)
            conn = store.connection
            tiers = conn.execute(
                "SELECT self_balance_tier, COUNT(*) FROM recipe_cfg_features "
                "GROUP BY self_balance_tier"
            ).fetchall()
            counts = [
                conn.execute(q).fetchone()
                for q in (
                    "SELECT COUNT(*) FROM wfs_active_suggestions WHERE intent = 'boost'",
                    "SELECT COUNT(*) FROM reserve_queue",
                    "SELECT COUNT(*) FROM operator_nudges WHERE status IN ('queued', 'active')",
                )
            ]
            next_tick = compute_next_heartbeat(datetime.now(UTC), cfg.timezone, cfg.heartbeat_times)
            return StatusResponse(
                agent_id=cfg.agent_id, gemini_model_id=cfg.gemini_model_id, auth_mode=cfg.auth_mode,
                apply_live=settings.apply_live, paused=settings.paused, timezone=cfg.timezone,
                heartbeat_times=list(cfg.heartbeat_times), next_tick_at=next_tick.isoformat(),
                has_voting_open=has_voting_open(store),
                plan_state_fingerprint=store.get_meta(META_PLAN_FINGERPRINT),
                cnf_initialized=store.is_cnf_initialized(), table_counts=store.table_counts(),
                self_balance_tier_counts={str(r[0]): int(r[1]) for r in tiers},
                active_boost_count=int(counts[0][0]) if counts[0] else 0,
                reserve_queue_count=int(counts[1][0]) if counts[1] else 0,
                queued_nudge_count=int(counts[2][0]) if counts[2] else 0,
                family_profile=profile_summary,
            )

    return await asyncio.to_thread(_read)


@router.patch("/settings", response_model=RuntimeSettings)
async def patch_settings(payload: SettingsPatchRequest, request: Request) -> RuntimeSettings:
    cfg = request.app.state.config

    def _write() -> RuntimeSettings:
        with DietitianStore(cfg.db_path) as store:
            return store.set_runtime_settings(
                cfg, apply_live=payload.apply_live, paused=payload.paused
            )

    async with request.app.state.op_lock:
        return await asyncio.to_thread(_write)


@router.post("/sync", response_model=SyncResponse)
async def post_sync(request: Request, payload: SyncRequest | None = None) -> SyncResponse:
    req, cfg = payload or SyncRequest(), request.app.state.config
    factory = request.app.state.mcp_client_factory

    def _run() -> SyncResponse:
        from canadian_food_guide.enrichment.features_sql import enrich_recipes
        from canadian_food_guide.mcp_client import build_wfs_mcp_client
        from canadian_food_guide.sync.wfs_sync import sync_wfs_state

        client = factory(cfg) if factory is not None else build_wfs_mcp_client(cfg)
        enrichment_summary = None

        def _enrich(store: DietitianStore) -> None:
            nonlocal enrichment_summary
            if store.is_cnf_initialized():
                enrichment_summary = enrich_recipes(store, force=req.force_enrich)

        with DietitianStore(cfg.db_path) as store:
            sync_s, attr = sync_wfs_state(
                store, client, full=req.full, from_week_offset=req.from_week_offset,
                to_week_offset=req.to_week_offset, secret=cfg.hearth_secret, enrich_fn=_enrich,
            )
        if not isinstance(sync_s, SyncSummary):
            sync_s = SyncSummary.model_validate(sync_s)
        if not isinstance(attr, AttributionSummary):
            attr = AttributionSummary.model_validate(attr)
        return SyncResponse(sync=sync_s, enrichment=enrichment_summary, attribution=attr)

    async with request.app.state.op_lock:
        return await asyncio.to_thread(_run)


@router.post("/runs/preview", response_model=PreviewResponse)
async def post_runs_preview(
    request: Request, payload: PreviewRequest | None = None
) -> PreviewResponse:
    req = payload or PreviewRequest()
    return await asyncio.to_thread(
        run_preview, request.app.state.config, what_if_nudge=req.what_if_nudge,
        target_week_offset=req.target_week_offset, offline_deterministic=req.offline_deterministic,
    )


@router.post("/runs/trigger", response_model=RoundDetail)
async def post_runs_trigger(
    request: Request, payload: TriggerRunRequest | None = None
) -> RoundDetail:
    req, cfg = payload or TriggerRunRequest(), request.app.state.config
    factory = request.app.state.mcp_client_factory
    client = factory(cfg) if factory is not None else None
    async with request.app.state.op_lock:
        return await asyncio.to_thread(
            run_tick, cfg, mcp_client=client, mode=req.mode, apply_override=req.apply,
            override_voting_freeze=req.override_voting_freeze,
            offline_deterministic=req.offline_deterministic,
        )


@router.get("/nudges", response_model=NudgeListResponse)
async def list_nudges(
    request: Request,
    status_filter: Literal["queued", "consumed", "cancelled", "all"] = Query(
        default="all", alias="status"
    ),
) -> NudgeListResponse:
    cfg = request.app.state.config

    def _read() -> NudgeListResponse:
        with DietitianStore(cfg.db_path) as store:
            return store_list_nudges(store, status=status_filter)

    return await asyncio.to_thread(_read)


@router.post("/nudges", response_model=NudgeItem, status_code=status.HTTP_201_CREATED)
async def create_nudge(payload: NudgeCreateRequest, request: Request) -> NudgeItem:
    cfg = request.app.state.config

    def _write() -> NudgeItem:
        with DietitianStore(cfg.db_path) as store:
            return store_create_nudge(store, payload)

    async with request.app.state.op_lock:
        return await asyncio.to_thread(_write)


@router.delete("/nudges/{nudge_id}", response_model=NudgeItem)
async def delete_nudge(nudge_id: str, request: Request) -> NudgeItem:
    cfg = request.app.state.config

    def _write() -> NudgeItem | None:
        with DietitianStore(cfg.db_path) as store:
            return store_cancel_nudge(store, nudge_id)

    async with request.app.state.op_lock:
        item = await asyncio.to_thread(_write)
    if item is None:
        raise HTTPException(status_code=404, detail="Nudge not found.")
    return item

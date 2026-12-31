from __future__ import annotations

import asyncio
import json
from datetime import datetime
from typing import Any

from fastapi import APIRouter, HTTPException, Query, Request

from canadian_food_guide.curation.schemas import (
    BackoffResetResponse,
    CombinatorialBalanceReport,
    EvalSnapshotsResponse,
    GapDigestEntry,
    ImpactAnalyticsResponse,
    RecipeEnrichmentResponse,
    RoundDetail,
    RoundItemDetail,
    RoundListResponse,
    RoundSummary,
    UpcomingWindowContext,
)
from canadian_food_guide.curation.snapshot_export import export_eval_snapshots
from canadian_food_guide.db.store import DietitianStore
from canadian_food_guide.enrichment.features_sql import (
    get_recipe_enrichment as load_recipe_enrichment,
)
from canadian_food_guide.sync.attribution import (
    compute_impact_analytics,
)
from canadian_food_guide.sync.attribution import (
    reset_recipe_backoff as clear_recipe_backoff,
)

router = APIRouter()


def _iso(v: Any) -> str | None:
    return v.isoformat() if isinstance(v, datetime) else (str(v) if v is not None else None)


@router.get("/rounds", response_model=RoundListResponse)
async def list_rounds(
    request: Request, limit: int = Query(default=20, ge=1, le=100),
    offset: int = Query(default=0, ge=0), include_dry_runs: bool = Query(default=False),
) -> RoundListResponse:
    cfg = request.app.state.config

    def _read() -> RoundListResponse:
        where = (
            "" if include_dry_runs else "WHERE trigger_kind NOT IN ('preview', 'preview_dry_run')"
        )
        with DietitianStore(cfg.db_path) as store:
            conn = store.connection
            total = conn.execute(f"SELECT COUNT(*) FROM suggestion_rounds {where}").fetchone()
            rows = conn.execute(
                f"SELECT round_id, created_at, trigger_kind, t4_action, llm_mode, model_id, "
                f"applied_to_mcp, target_week_start FROM suggestion_rounds {where} "
                f"ORDER BY created_at DESC LIMIT ? OFFSET ?",
                [limit, offset],
            ).fetchall()
            items: list[RoundSummary] = []
            for r in rows:
                rid = str(r[0])
                c = conn.execute(
                    "SELECT SUM(CASE WHEN slot_kind IN ('boost','active_boost') THEN 1 ELSE 0 END),"
                    " SUM(CASE WHEN slot_kind='reserve' THEN 1 ELSE 0 END), "
                    "SUM(CASE WHEN matched_at IS NOT NULL THEN 1 ELSE 0 END), "
                    "SUM(CASE WHEN first_planned_at IS NOT NULL THEN 1 ELSE 0 END), "
                    "SUM(CASE WHEN outcome_status='cooked' THEN 1 ELSE 0 END), "
                    "SUM(CASE WHEN outcome_status='planned_then_swapped' THEN 1 ELSE 0 END), "
                    "SUM(CASE WHEN outcome_status='expired_unselected' THEN 1 ELSE 0 END) "
                    "FROM suggestion_round_items WHERE round_id = ?", [rid],
                ).fetchone()
                n_ids = conn.execute(
                    "SELECT nudge_id FROM suggestion_round_nudges WHERE round_id = ?", [rid]
                ).fetchall()
                items.append(RoundSummary(
                    round_id=rid, created_at=_iso(r[1]) or "", trigger_kind=str(r[2]),
                    t4_action=str(r[3]), llm_mode=str(r[4]), model_id=str(r[5]),
                    applied_to_mcp=bool(r[6]), target_week_start=_iso(r[7]),
                    boost_count=int(c[0] or 0) if c else 0,
                    reserve_count=int(c[1] or 0) if c else 0,
                    matched_count=int(c[2] or 0) if c else 0,
                    planned_count=int(c[3] or 0) if c else 0,
                    cooked_count=int(c[4] or 0) if c else 0,
                    swapped_count=int(c[5] or 0) if c else 0,
                    expired_count=int(c[6] or 0) if c else 0,
                    nudge_ids=[str(n[0]) for n in n_ids],
                ))
            return RoundListResponse(items=items, total=int(total[0]) if total else 0)

    return await asyncio.to_thread(_read)


@router.get("/rounds/{round_id}", response_model=RoundDetail)
async def get_round_detail(round_id: str, request: Request) -> RoundDetail:
    cfg = request.app.state.config

    def _read() -> RoundDetail | None:
        with DietitianStore(cfg.db_path) as store:
            conn = store.connection
            row = conn.execute(
                "SELECT round_id, created_at, trigger_kind, t4_action, llm_mode, model_id, "
                "applied_to_mcp, target_week_start, window_context_json, gap_digest_json, "
                "guardrail_audit_json, balance_report_json "
                "FROM suggestion_rounds WHERE round_id = ?",
                [round_id],
            ).fetchone()
            if not row:
                return None
            item_rows = conn.execute(
                "SELECT i.recipe_id, COALESCE(r.title, i.recipe_id), i.slot_kind, i.priority, "
                "i.pre_nudge_mmr_rank, i.nudge_elevated, i.rationale, i.outcome_status, "
                "i.planned_date, i.planned_role, i.cooked_date, COALESCE(f.protein_family, ''), "
                "COALESCE(r.recipe_cuisine, ''), COALESCE(c.meal_format, ''), "
                "COALESCE(f.vf_share, 0.0), COALESCE(f.effective_fibre_g, 0.0), "
                "COALESCE(f.effective_sat_trans_g, 0.0), COALESCE(f.effective_sodium_mg, 0.0) "
                "FROM suggestion_round_items i LEFT JOIN wfs_recipes r ON r.id = i.recipe_id "
                "LEFT JOIN recipe_cfg_features f ON f.recipe_id = i.recipe_id "
                "LEFT JOIN recipe_culinary_enrichment c ON c.recipe_id = i.recipe_id "
                "WHERE i.round_id = ? ORDER BY COALESCE(i.priority, 999) ASC", [round_id],
            ).fetchall()
            n_ids = conn.execute(
                "SELECT nudge_id FROM suggestion_round_nudges WHERE round_id = ?", [round_id]
            ).fetchall()
        parsed = [
            RoundItemDetail(
                recipe_id=str(ir[0]), title=str(ir[1]), slot_kind=str(ir[2]),
                priority=int(ir[3]) if ir[3] is not None else None,
                pre_nudge_mmr_rank=int(ir[4]) if ir[4] is not None else None,
                nudge_elevated=bool(ir[5]), rationale=str(ir[6] or ""),
                outcome_status=str(ir[7] or "pending"), planned_date=_iso(ir[8]),
                planned_role=str(ir[9]) if ir[9] is not None else None, cooked_date=_iso(ir[10]),
                protein_family=str(ir[11]), cuisine=str(ir[12]), meal_format=str(ir[13]),
                vf_share=float(ir[14]), effective_fibre_g=float(ir[15]),
                effective_sat_trans_g=float(ir[16]), effective_sodium_mg=float(ir[17]),
            )
            for ir in item_rows
        ]
        return RoundDetail(
            round_id=str(row[0]), created_at=_iso(row[1]) or "", trigger_kind=str(row[2]),
            t4_action=str(row[3]), llm_mode=str(row[4]), model_id=str(row[5]),
            applied_to_mcp=bool(row[6]), target_week_start=_iso(row[7]),
            boosts=[i for i in parsed if i.slot_kind in {"boost", "active_boost"}],
            reserves=[i for i in parsed if i.slot_kind == "reserve"],
            window_context=UpcomingWindowContext.model_validate(json.loads(row[8] or "{}")),
            gap_digest=[GapDigestEntry.model_validate(g) for g in json.loads(row[9] or "[]")],
            guardrail_audit=json.loads(row[10] or "{}"),
            balance_report=CombinatorialBalanceReport.model_validate(json.loads(row[11] or "{}")),
            applied_nudge_ids=[str(n[0]) for n in n_ids],
        )

    detail = await asyncio.to_thread(_read)
    if detail is None:
        raise HTTPException(status_code=404, detail="Round not found.")
    return detail


@router.get("/analytics/impact", response_model=ImpactAnalyticsResponse)
async def get_impact_analytics(
    request: Request, weeks: int = Query(default=12, ge=1, le=52)
) -> ImpactAnalyticsResponse:
    cfg = request.app.state.config

    def _read() -> ImpactAnalyticsResponse:
        with DietitianStore(cfg.db_path) as store:
            return compute_impact_analytics(store, weeks=weeks)

    return await asyncio.to_thread(_read)


@router.get("/recipes/{recipe_id}/enrichment", response_model=RecipeEnrichmentResponse)
async def get_recipe_enrichment(recipe_id: str, request: Request) -> RecipeEnrichmentResponse:
    cfg = request.app.state.config

    def _read() -> RecipeEnrichmentResponse | None:
        with DietitianStore(cfg.db_path) as store:
            return load_recipe_enrichment(store, recipe_id)

    res = await asyncio.to_thread(_read)
    if res is None:
        raise HTTPException(status_code=404, detail="Recipe enrichment not found.")
    return res


@router.post("/recipes/{recipe_id}/reset-backoff", response_model=BackoffResetResponse)
async def reset_recipe_backoff(recipe_id: str, request: Request) -> BackoffResetResponse:
    cfg = request.app.state.config

    def _write() -> BackoffResetResponse | None:
        with DietitianStore(cfg.db_path) as store:
            if not store.connection.execute(
                "SELECT 1 FROM wfs_recipes WHERE id = ?", [recipe_id]
            ).fetchone():
                return None
            return clear_recipe_backoff(store, recipe_id)

    async with request.app.state.op_lock:
        res = await asyncio.to_thread(_write)
    if res is None:
        raise HTTPException(status_code=404, detail="Recipe not found.")
    return res


@router.get("/evals/snapshots", response_model=EvalSnapshotsResponse)
async def get_eval_snapshots(
    request: Request, limit: int = Query(default=25, ge=1, le=100)
) -> EvalSnapshotsResponse:
    cfg = request.app.state.config

    def _read() -> EvalSnapshotsResponse:
        with DietitianStore(cfg.db_path) as store:
            return export_eval_snapshots(store, limit=limit)

    return await asyncio.to_thread(_read)

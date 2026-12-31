from __future__ import annotations

from typing import Any

from pydantic import Field

from canadian_food_guide.curation.api_schemas import _StrictModel
from canadian_food_guide.curation.domain_schemas import (
    CombinatorialBalanceReport,
    FrozenEvalSnapshot,
    GapDigestEntry,
    UpcomingWindowContext,
)


class RoundItemDetail(_StrictModel):
    recipe_id: str
    title: str
    slot_kind: str
    priority: int | None = None
    pre_nudge_mmr_rank: int | None = None
    nudge_elevated: bool = False
    rationale: str = ""
    outcome_status: str = "pending"
    planned_date: str | None = None
    planned_role: str | None = None
    cooked_date: str | None = None
    protein_family: str = ""
    cuisine: str = ""
    meal_format: str = ""
    vf_share: float = 0.0
    effective_fibre_g: float = 0.0
    effective_sat_trans_g: float = 0.0
    effective_sodium_mg: float = 0.0


class RoundSummary(_StrictModel):
    round_id: str
    created_at: str
    trigger_kind: str
    t4_action: str
    llm_mode: str
    model_id: str
    applied_to_mcp: bool
    target_week_start: str | None = None
    boost_count: int = 0
    reserve_count: int = 0
    matched_count: int = 0
    planned_count: int = 0
    cooked_count: int = 0
    swapped_count: int = 0
    expired_count: int = 0
    nudge_ids: list[str] = Field(default_factory=list)


class RoundDetail(_StrictModel):
    round_id: str
    created_at: str
    trigger_kind: str
    t4_action: str
    llm_mode: str
    model_id: str
    applied_to_mcp: bool
    target_week_start: str | None = None
    boosts: list[RoundItemDetail] = Field(default_factory=list)
    reserves: list[RoundItemDetail] = Field(default_factory=list)
    window_context: UpcomingWindowContext
    gap_digest: list[GapDigestEntry] = Field(default_factory=list)
    guardrail_audit: dict[str, Any] = Field(default_factory=dict)
    balance_report: CombinatorialBalanceReport
    applied_nudge_ids: list[str] = Field(default_factory=list)


class RoundListResponse(_StrictModel):
    items: list[RoundSummary] = Field(default_factory=list)
    total: int = 0


class PreviewResponse(_StrictModel):
    target_week_start: str
    llm_mode: str
    model_id: str
    boosts: list[RoundItemDetail]
    reserves: list[RoundItemDetail]
    balance_report: CombinatorialBalanceReport
    window_context: UpcomingWindowContext
    gap_digest: list[GapDigestEntry]
    markdown: str


class EvalSnapshotCase(_StrictModel):
    case_id: str
    kind: str
    snapshot: FrozenEvalSnapshot
    observed_outcomes: dict[str, str] = Field(default_factory=dict)


class EvalSnapshotsResponse(_StrictModel):
    items: list[EvalSnapshotCase] = Field(default_factory=list)

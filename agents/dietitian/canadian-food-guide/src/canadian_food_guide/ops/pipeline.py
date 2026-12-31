from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

from canadian_food_guide.config import DietitianConfig
from canadian_food_guide.curation.agent import curate_round
from canadian_food_guide.curation.constraints import compile_constraints
from canadian_food_guide.curation.guardrails import validate_and_publish_round
from canadian_food_guide.curation.schemas import (
    ExtractedNudgeTags,
    FrozenEvalSnapshot,
    NudgeItem,
    RoundDetail,
)
from canadian_food_guide.db.store import DietitianStore
from canadian_food_guide.enrichment.calendar_context import build_upcoming_window_context
from canadian_food_guide.enrichment.nudges import active_nudges_for_round, extract_nudge_tags
from canadian_food_guide.enrichment.selector import (
    evaluate_combinatorial_210,
    rank_deterministic_14,
    select_mmr_candidates,
)
from canadian_food_guide.family_profile import FamilyProfile, load_family_profile


def _load_profile_safe(config: DietitianConfig) -> FamilyProfile | None:
    if config.family_profile_path is None:
        return None
    return load_family_profile(config.family_profile_path)


def run_curation_round(
    store: DietitianStore,
    config: DietitianConfig,
    *,
    mcp_client: Any = None,
    model: Any = None,
    trigger_kind: str = "tick",
    t4_action: str = "FULL_REFRESH",
    apply_live: bool | None = None,
    offline_deterministic: bool = False,
    target_week_offset: int = 0,
    what_if_nudge: str | None = None,
    now: datetime | None = None,
) -> RoundDetail:
    """Execute the full deterministic -> zero-PII Gemini -> double-gate pipeline."""
    stamp = now if now is not None else datetime.now(UTC)
    profile = _load_profile_safe(config)
    window = build_upcoming_window_context(store, target_week_offset=target_week_offset)
    compiled = compile_constraints(profile, weekend_open=window.open_weekends > 0)

    is_dry_run = trigger_kind == "preview_dry_run"
    nudges: list[NudgeItem] = [] if is_dry_run else active_nudges_for_round(store, now=stamp)
    effective_nudges = list(nudges)
    nudge_tags: list[ExtractedNudgeTags] = [n.extracted_tags for n in nudges]
    if what_if_nudge:
        what_if_tags = extract_nudge_tags(what_if_nudge)
        nudge_tags.append(what_if_tags)
        effective_nudges.append(
            NudgeItem(
                nudge_id="what-if-preview",
                created_at=stamp.isoformat(),
                note=what_if_nudge,
                scope="next_round",
                max_slots=3,
                extracted_tags=what_if_tags,
                status="queued",
            )
        )

    candidates = select_mmr_candidates(
        store, compiled.sql_safety_filter, compiled.rubric, window, effective_nudges, limit=24
    )
    ranked = rank_deterministic_14(candidates, compiled.rubric, effective_nudges)
    ranked_ids = {c.recipe_id for c in ranked}
    ordered_candidates = ranked + [c for c in candidates if c.recipe_id not in ranked_ids]

    snapshot = FrozenEvalSnapshot(
        target_week_start=window.target_week_start,
        rubric=compiled.rubric,
        window_context=window,
        active_nudge_tags=nudge_tags,
        candidates=ordered_candidates,
    )
    output, llm_mode, model_id = curate_round(
        config,
        snapshot,
        model=model,
        offline_deterministic=offline_deterministic,
    )
    balance_report = evaluate_combinatorial_210(ordered_candidates[:10])
    effective_apply = False if is_dry_run else apply_live
    return validate_and_publish_round(
        store,
        config,
        ordered_candidates,
        output,
        compiled,
        snapshot,
        trigger_kind=trigger_kind,
        t4_action=t4_action,
        llm_mode=llm_mode,
        model_id=model_id,
        apply_override=effective_apply,
        mcp_client=mcp_client,
        now=stamp,
        balance_report=balance_report,
        nudge_items=[] if is_dry_run else nudges,
    )

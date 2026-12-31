from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field


class _StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class HealthResponse(_StrictModel):
    ok: bool = True


class RuntimeSettings(_StrictModel):
    apply_live: bool = False
    paused: bool = False


class SettingsPatchRequest(_StrictModel):
    apply_live: bool | None = None
    paused: bool | None = None


class SyncRequest(_StrictModel):
    full: bool = False
    force_enrich: bool = False
    from_week_offset: int = Field(default=-12, ge=-52, le=0)
    to_week_offset: int = Field(default=2, ge=0, le=12)


class SyncSummary(_StrictModel):
    mode: str
    manifest_count: int
    fetched_recipes: int
    deleted_recipes: int
    weeks_synced: int
    days_synced: int
    dishes_synced: int
    active_suggestions_count: int
    plan_state_fingerprint: str


class EnrichmentSummary(_StrictModel):
    recipes_total: int
    recipes_enriched: int
    recipes_skipped: int
    supplies_enriched: int
    matched_supplies: int
    unmatched_supplies: int
    match_rate: float
    elapsed_ms: float


class AttributionSummary(_StrictModel):
    items_checked: int = 0
    newly_matched: int = 0
    newly_planned: int = 0
    newly_cooked: int = 0
    newly_swapped: int = 0
    newly_expired: int = 0
    backoff_incremented: int = 0
    backoff_reset: int = 0


class SyncResponse(_StrictModel):
    sync: SyncSummary
    enrichment: EnrichmentSummary | None = None
    attribution: AttributionSummary


class ExtractedNudgeTags(_StrictModel):
    protein_families: list[str] = Field(default_factory=list)
    appliances: list[str] = Field(default_factory=list)
    meal_formats: list[str] = Field(default_factory=list)
    cuisines: list[str] = Field(default_factory=list)
    quick_preferred: bool = False
    sheet_pan_preferred: bool = False
    comfort_preferred: bool = False


class NudgeCreateRequest(_StrictModel):
    note: str = Field(min_length=1, max_length=280)
    scope: Literal["next_round", "until_date"] = "next_round"
    expires_at: str | None = None
    max_slots: int = Field(default=3, ge=1, le=3)


class NudgeItem(_StrictModel):
    nudge_id: str
    created_at: str
    note: str
    scope: str
    expires_at: str | None = None
    max_slots: int = 3
    extracted_tags: ExtractedNudgeTags
    status: str
    linked_round_ids: list[str] = Field(default_factory=list)
    elevated_pick_count: int = 0
    cooked_count: int = 0


class NudgeListResponse(_StrictModel):
    items: list[NudgeItem] = Field(default_factory=list)


class PreviewRequest(_StrictModel):
    what_if_nudge: str | None = None
    target_week_offset: int = Field(default=0, ge=-2, le=4)
    offline_deterministic: bool = False


class TriggerRunRequest(_StrictModel):
    mode: Literal["tick", "force_refresh"] = "tick"
    apply: bool | None = None
    override_voting_freeze: bool = False
    offline_deterministic: bool = False


class ImpactFunnelBucket(_StrictModel):
    suggested: int = 0
    matched: int = 0
    planned: int = 0
    cooked: int = 0
    planned_then_swapped: int = 0
    expired_unselected: int = 0
    avg_rank_lift: float | None = None


class PriorityHitSlot(_StrictModel):
    priority: int
    suggested: int = 0
    planned: int = 0
    cooked: int = 0


class NutritionalLiftSummary(_StrictModel):
    agent_cooked_count: int = 0
    organic_cooked_count: int = 0
    agent_avg_vf_share: float | None = None
    organic_avg_vf_share: float | None = None
    agent_avg_fibre_g: float | None = None
    organic_avg_fibre_g: float | None = None
    agent_avg_sodium_mg: float | None = None
    organic_avg_sodium_mg: float | None = None
    agent_avg_sat_trans_g: float | None = None
    organic_avg_sat_trans_g: float | None = None


class ImpactAnalyticsResponse(_StrictModel):
    weeks: int = 12
    autonomous: ImpactFunnelBucket
    nudged: ImpactFunnelBucket
    priority_curve: list[PriorityHitSlot] = Field(default_factory=list)
    nutritional_lift: NutritionalLiftSummary


class SupplyEnrichmentItem(_StrictModel):
    ordinal: int
    raw_name: str
    matched_food_code: int | None = None
    cnf_food_group_code: int | None = None
    match_method: str
    match_confidence: float
    estimated_grams: float | None = None
    grams_source: str
    plate_pillar: str
    allergen_flags: list[str] = Field(default_factory=list)


class RecipeEnrichmentResponse(_StrictModel):
    recipe_id: str
    title: str
    cuisine: str
    meal_format: str
    protein_family: str
    self_balance_tier: str
    intrinsic_balance_score: float
    vf_share: float
    sg_share: float
    pf_share: float
    cnf_coverage: float
    effective_protein_g: float
    effective_fibre_g: float
    effective_sat_trans_g: float
    effective_sodium_mg: float
    fop_sodium_pass: bool
    fop_sat_fat_pass: bool
    badges: list[str] = Field(default_factory=list)
    allergen_tags: list[str] = Field(default_factory=list)
    is_deep_fried: bool = False
    has_cooking_alcohol: bool = False
    times_boosted_without_selection: int = 0
    cooldown_until: str | None = None
    supplies: list[SupplyEnrichmentItem] = Field(default_factory=list)


class BackoffResetResponse(_StrictModel):
    recipe_id: str
    times_boosted_without_selection: int = 0
    cooldown_until: str | None = None


class StatusResponse(_StrictModel):
    agent_id: str
    gemini_model_id: str
    auth_mode: str
    apply_live: bool
    paused: bool
    timezone: str
    heartbeat_times: list[str]
    next_tick_at: str
    has_voting_open: bool
    plan_state_fingerprint: str | None = None
    cnf_initialized: bool
    table_counts: dict[str, int]
    self_balance_tier_counts: dict[str, int]
    active_boost_count: int
    reserve_queue_count: int
    queued_nudge_count: int
    family_profile: dict[str, Any]

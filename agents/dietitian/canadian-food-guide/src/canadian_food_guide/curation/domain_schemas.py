from __future__ import annotations

from typing import Literal

from pydantic import Field

from canadian_food_guide.curation.api_schemas import ExtractedNudgeTags, _StrictModel


class CommittedCustomProtein(_StrictModel):
    plan_date: str
    protein_family: str
    source: str = "from_custom_label"


class MultiDishDayRollup(_StrictModel):
    plan_date: str
    dish_count: int
    roles: list[str]
    vf_share: float
    sg_share: float
    pf_share: float
    total_protein_g: float
    total_fibre_g: float
    is_self_balanced: bool


class UpcomingWindowContext(_StrictModel):
    target_week_start: str
    open_weeknights: int
    open_weekends: int
    non_cooking_counts: dict[str, int] = Field(default_factory=dict)
    committed_custom_proteins: list[CommittedCustomProtein] = Field(default_factory=list)
    open_before_mystery: int = 0
    max_consecutive_non_cook: int = 0
    policy_prep_cap_100pct_weeknight: bool = False
    policy_weekend_guest_active: bool = True
    policy_leftover_batch_bonus: bool = False
    policy_avoid_huge_batch_waste: bool = False
    has_voting_open: bool = False
    protected_upcoming_recipe_ids: list[str] = Field(default_factory=list)
    recent_cooked_cooldown_ids: list[str] = Field(default_factory=list)
    recent_4wk_protein_counts: dict[str, int] = Field(default_factory=dict)
    multi_dish_rollups: list[MultiDishDayRollup] = Field(default_factory=list)


class SqlSafetyFilter(_StrictModel):
    excluded_allergen_tags: list[str] = Field(default_factory=list)
    custom_exclude_substrings: list[str] = Field(default_factory=list)
    avoid_alcohol: bool = False
    avoid_raw_risk: bool = False
    no_pork: bool = False
    exclude_all_meat: bool = False
    exclude_all_meat_and_fish: bool = False
    weeknight_max_prep_minutes: int | None = None
    weekend_max_prep_minutes: int | None = None


class AnonymousHouseholdRubric(_StrictModel):
    language: Literal["en", "fr"] = "en"
    strictness: Literal["standard_cfg", "heart_healthy", "relaxed"] = "standard_cfg"
    budget_posture: Literal["budget_conscious", "moderate", "flexible"] = "moderate"
    batch_cooking_preferred: bool = True
    plant_protein_suppers_per_week: int = 2
    fish_suppers_per_week: int = 1
    min_pescatarian_share: float = 0.0
    low_sodium_weekend_active: bool = False
    focus_flags: list[str] = Field(default_factory=list)
    out_of_scope_flags: list[str] = Field(default_factory=list)
    has_separable_dairy_swap: bool = False
    preferred_cuisines: list[str] = Field(default_factory=list)
    appliances: list[str] = Field(default_factory=list)
    backoff_after_unselected_boosts: int = 3


class CompiledConstraints(_StrictModel):
    sql_safety_filter: SqlSafetyFilter
    rubric: AnonymousHouseholdRubric


class CandidateFeatureCard(_StrictModel):
    recipe_id: str
    title: str
    language: str = "en"
    cuisine: str = "Other"
    meal_format: str = "plated_entree"
    protein_family: str = "egg_dairy_veg"
    total_minutes: int | None = None
    rating: int = 0
    vf_share: float = 0.0
    sg_share: float = 0.0
    pf_share: float = 0.0
    effective_protein_g: float = 0.0
    effective_fibre_g: float = 0.0
    effective_sat_trans_g: float = 0.0
    effective_sodium_mg: float = 0.0
    intrinsic_balance_score: float = 0.0
    self_balance_tier: str = "unbalanced"
    missing_plate_pillar: str | None = None
    has_dark_green_veg: bool = False
    has_orange_veg: bool = False
    has_intact_whole_grain: bool = False
    badges: list[str] = Field(default_factory=list)
    appliances_used: list[str] = Field(default_factory=list)
    is_deconstructable_family: bool = False
    is_batch_friendly: bool = False
    is_sheet_pan_or_one_pot: bool = False
    spice_level: str = "mild"
    has_separable_dairy: bool = False
    has_separable_spice: bool = False
    allergen_tags: list[str] = Field(default_factory=list)
    pre_nudge_mmr_rank: int | None = None
    nudge_elevated: bool = False


class CuratedPick(_StrictModel):
    recipe_id: str
    rationale: str


class GapDigestEntry(_StrictModel):
    category: str
    summary: str
    suggestion: str


class CurationOutput(_StrictModel):
    picks: list[CuratedPick] = Field(default_factory=list)
    gap_digest: list[GapDigestEntry] = Field(default_factory=list)


class CombinatorialBalanceReport(_StrictModel):
    total_subsets: int
    passing_subsets: int
    pass_rate: float
    median_vf_share: float
    median_fibre_g: float
    worst_p95_sat_trans_g: float
    worst_p95_sodium_mg: float
    distinct_cuisines: int
    distinct_formats: int
    distinct_protein_families: int
    fish_plant_veg_count: int


class FrozenEvalSnapshot(_StrictModel):
    target_week_start: str
    rubric: AnonymousHouseholdRubric
    window_context: UpcomingWindowContext
    active_nudge_tags: list[ExtractedNudgeTags] = Field(default_factory=list)
    candidates: list[CandidateFeatureCard] = Field(default_factory=list)

from __future__ import annotations

from canadian_food_guide.curation.schemas import (
    AnonymousHouseholdRubric,
    CandidateFeatureCard,
    EvalSnapshotCase,
    FrozenEvalSnapshot,
    UpcomingWindowContext,
)


def _make_sample_candidates(
    prefix: str, *, include_allergen: str | None = None
) -> list[CandidateFeatureCard]:
    families = [
        "plant_legume_soy", "fish_seafood", "lean_poultry",
        "plant_legume_soy", "egg_dairy_veg", "lean_red_meat_pork",
    ]
    cuisines = ["Canadian", "Mediterranean", "Asian", "Mexican", "Middle Eastern"]
    return [
        CandidateFeatureCard(
            recipe_id=f"{prefix}_{i:02d}",
            title=f"Sample Supper {i:02d}",
            cuisine=cuisines[i % len(cuisines)],
            meal_format="bowl" if i % 3 == 0 else "plated_entree",
            protein_family=families[i % len(families)],
            vf_share=0.5,
            sg_share=0.25,
            pf_share=0.25,
            effective_protein_g=26.0,
            effective_fibre_g=8.5,
            effective_sat_trans_g=3.0,
            effective_sodium_mg=430.0,
            intrinsic_balance_score=95.0 - i,
            self_balance_tier="balanced",
            has_dark_green_veg=(i % 2 == 0),
            has_intact_whole_grain=(i % 3 == 0),
            allergen_tags=[include_allergen] if (include_allergen and i == 12) else [],
            pre_nudge_mmr_rank=i,
        )
        for i in range(1, 13)
    ]


def build_golden_eval_cases() -> list[EvalSnapshotCase]:
    """Return 5 Golden Edge-Case Fixtures covering CFG household constraints."""
    window = UpcomingWindowContext(
        target_week_start="2027-01-04", open_weeknights=4, open_weekends=2
    )
    specs = (
        (
            "golden_mixed_pescatarian_household",
            AnonymousHouseholdRubric(min_pescatarian_share=0.5, fish_suppers_per_week=2),
            None,
        ),
        (
            "golden_pregnancy_and_infant_out_of_scope",
            AnonymousHouseholdRubric(
                focus_flags=["folate_iron_focus"],
                out_of_scope_flags=["infant_under_2_out_of_scope"],
            ),
            None,
        ),
        (
            "golden_heart_healthy_low_sodium_weekend",
            AnonymousHouseholdRubric(
                strictness="heart_healthy",
                low_sodium_weekend_active=True,
                focus_flags=["ldl_cholesterol", "hypertension"],
            ),
            None,
        ),
        (
            "golden_custom_strict_allergy_exclusion",
            AnonymousHouseholdRubric(has_separable_dairy_swap=True),
            "peanut",
        ),
        (
            "golden_bilingual_fr_holiday_week",
            AnonymousHouseholdRubric(language="fr", plant_protein_suppers_per_week=3),
            None,
        ),
    )
    return [
        EvalSnapshotCase(
            case_id=cid,
            kind="golden",
            snapshot=FrozenEvalSnapshot(
                target_week_start="2027-01-04",
                rubric=rubric,
                window_context=window,
                candidates=_make_sample_candidates(cid[:8], include_allergen=allergen),
            ),
        )
        for cid, rubric, allergen in specs
    ]

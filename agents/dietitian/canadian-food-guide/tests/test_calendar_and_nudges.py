from __future__ import annotations

import json
from datetime import UTC, date, datetime
from pathlib import Path

import pytest

from canadian_food_guide.curation.schemas import (
    AnonymousHouseholdRubric,
    NudgeCreateRequest,
    SqlSafetyFilter,
)
from canadian_food_guide.db.store import DietitianStore
from canadian_food_guide.enrichment.calendar_context import build_upcoming_window_context
from canadian_food_guide.enrichment.nudges import (
    active_nudges_for_round,
    cancel_nudge,
    create_nudge,
    extract_nudge_tags,
    list_nudges,
    score_nudge_affinity,
)
from canadian_food_guide.enrichment.selector import (
    evaluate_combinatorial_210,
    rank_deterministic_14,
    select_mmr_candidates,
)


@pytest.fixture()
def store(tmp_path: Path) -> DietitianStore:
    s = DietitianStore(tmp_path / "cal_nudges.duckdb")
    s.open()
    yield s
    s.close()


def _seed_enriched_recipe(
    store: DietitianStore,
    *,
    recipe_id: str,
    title: str,
    cuisine: str,
    meal_format: str,
    protein_family: str,
    score: float,
    vf_share: float = 0.50,
    sg_share: float = 0.25,
    pf_share: float = 0.25,
    veg_fruit_g: float = 200.0,
    starch_grain_g: float = 100.0,
    protein_food_g: float = 100.0,
    effective_protein_g: float = 28.0,
    effective_fibre_g: float = 7.5,
    effective_sat_trans_g: float = 4.0,
    effective_sodium_mg: float = 550.0,
    total_minutes: int = 30,
    allergens: list[str] | None = None,
    supplies: list[str] | None = None,
    appliances: list[str] | None = None,
    is_deep_fried: bool = False,
    has_cooking_alcohol: bool = False,
    has_raw_risk: bool = False,
    is_sheet_pan: bool = False,
    self_balance_tier: str = "tier1_strict",
) -> None:
    now = datetime(2026, 12, 31, 12, 0, tzinfo=UTC)
    store.connection.execute(
        """
        INSERT INTO wfs_recipes (
            id, title, in_language, recipe_cuisine, servings, total_minutes,
            is_discoverable, cooked_suppressed, rotation_human_off, supper_suitable,
            rating, schema_org_json, content_hash, synced_at
        ) VALUES (?, ?, 'en', ?, 2.0, ?, TRUE, FALSE, FALSE, TRUE, 3, '{}', 'h1', ?)
        """,
        [recipe_id, title, cuisine, total_minutes, now],
    )
    for idx, raw in enumerate(supplies or []):
        store.connection.execute(
            "INSERT INTO wfs_recipe_supplies VALUES (?, ?, ?, 100, 'g')",
            [recipe_id, idx, raw],
        )
    store.connection.execute(
        """
        INSERT INTO recipe_culinary_enrichment (
            recipe_id, meal_format, cooking_methods, appliances_used, spice_level,
            has_separable_spice, has_separable_dairy, is_deep_fried,
            is_sheet_pan_or_one_pot, is_deconstructable_family, is_batch_friendly,
            has_cooking_alcohol, has_raw_or_unpasteurized_risk
        ) VALUES (?, ?, ['oven'], ?, 'mild', FALSE, FALSE, ?, ?, FALSE, TRUE, ?, ?)
        """,
        [
            recipe_id,
            meal_format,
            appliances or ["stovetop"],
            is_deep_fried,
            is_sheet_pan,
            has_cooking_alcohol,
            has_raw_risk,
        ],
    )
    store.connection.execute(
        """
        INSERT INTO recipe_cfg_features (
            recipe_id, content_hash, quantified_supplies, matched_supplies,
            cnf_coverage, match_confidence, veg_fruit_g, starch_grain_g, protein_food_g,
            vf_share, sg_share, pf_share, has_dark_green_veg, has_orange_veg,
            has_intact_whole_grain, protein_family, effective_protein_g,
            effective_fibre_g, effective_sat_trans_g, effective_sodium_mg,
            unsat_to_sat_ratio, iron_mg, calcium_mg, potassium_mg, vit_d_ug,
            vit_b12_ug, vit_c_mg, folate_dfe_ug, badge_iron_vitc_synergy,
            badge_bone_ca_vitd, badge_heart_healthy_ldl, badge_b12_source,
            fop_sodium_pass, fop_sat_fat_pass, intrinsic_balance_score,
            self_balance_tier, missing_plate_pillar, allergen_tags, enriched_at
        ) VALUES (
            ?, 'h1', 5, 5, 1.0, 0.98, ?, ?, ?, ?, ?, ?, TRUE, FALSE, TRUE,
            ?, ?, ?, ?, ?, 2.0, 3.0, 120.0, 600.0, 1.0, 1.0, 20.0, 100.0,
            TRUE, FALSE, TRUE, TRUE, TRUE, TRUE, ?, ?, NULL, ?, ?
        )
        """,
        [
            recipe_id,
            veg_fruit_g,
            starch_grain_g,
            protein_food_g,
            vf_share,
            sg_share,
            pf_share,
            protein_family,
            effective_protein_g,
            effective_fibre_g,
            effective_sat_trans_g,
            effective_sodium_mg,
            score,
            self_balance_tier,
            allergens or [],
            now,
        ],
    )


def test_calendar_window_context_and_multi_dish_rollup(store: DietitianStore) -> None:
    now = datetime(2026, 12, 31, 12, 0, tzinfo=UTC)
    _seed_enriched_recipe(
        store,
        recipe_id="main-1",
        title="Chicken Tikka",
        cuisine="Indian",
        meal_format="skillet_stirfry_curry",
        protein_family="lean_poultry",
        score=80.0,
        veg_fruit_g=60.0,
        starch_grain_g=90.0,
        protein_food_g=160.0,
        vf_share=0.19,
        sg_share=0.29,
        pf_share=0.52,
        effective_protein_g=35.0,
        effective_fibre_g=2.5,
    )
    _seed_enriched_recipe(
        store,
        recipe_id="side-1",
        title="Salade de brocoli",
        cuisine="French",
        meal_format="plated_entree",
        protein_family="egg_dairy_veg",
        score=70.0,
        veg_fruit_g=220.0,
        starch_grain_g=0.0,
        protein_food_g=10.0,
        vf_share=0.96,
        sg_share=0.0,
        pf_share=0.04,
        effective_protein_g=4.0,
        effective_fibre_g=4.5,
    )
    _seed_enriched_recipe(
        store,
        recipe_id="past-main",
        title="Past Salmon",
        cuisine="Canadian",
        meal_format="plated_entree",
        protein_family="fish_seafood",
        score=85.0,
    )

    weeks = [
        (date(2026, 12, 21), -1, "closed"),
        (date(2026, 12, 28), 0, "voting"),
        (date(2027, 1, 4), 1, "open"),
    ]
    for ws, off, status in weeks:
        store.connection.execute(
            "INSERT INTO wfs_meal_plan_weeks VALUES (?, ?, ?, '[]', ?)", [ws, off, status, now]
        )

    # Week -1: past cooked main
    store.connection.execute(
        "INSERT INTO wfs_meal_plan_days VALUES (?, ?, 'closed', NULL, NULL, 2, FALSE, ?)",
        [date(2026, 12, 22), date(2026, 12, 21), now],
    )
    store.connection.execute(
        "INSERT INTO wfs_meal_plan_dishes VALUES (?, 0, 'past-main', 'main')",
        [date(2026, 12, 22)],
    )

    # Week 0: Mon multi-dish, Thu open before Fri mystery, Sat custom steak, Sun order_in
    days_w0 = [
        (date(2026, 12, 28), "open", None, None, False),
        (date(2026, 12, 29), "open", None, None, False),
        (date(2026, 12, 30), "open", None, None, False),
        (date(2026, 12, 31), "open", None, None, False),
        (date(2027, 1, 1), "open", "mystery", None, False),
        (date(2027, 1, 2), "open", "custom", "Filet mignon chez Denise", False),
        (date(2027, 1, 3), "open", "order_in", None, False),
    ]
    for pd, st, nc, lbl, host in days_w0:
        store.connection.execute(
            "INSERT INTO wfs_meal_plan_days VALUES (?, ?, ?, ?, ?, 2, ?, ?)",
            [pd, date(2026, 12, 28), st, nc, lbl, host, now],
        )
    store.connection.execute(
        "INSERT INTO wfs_meal_plan_dishes "
        "VALUES (?, 0, 'main-1', 'main'), (?, 1, 'side-1', 'side')",
        [date(2026, 12, 28), date(2026, 12, 28)],
    )

    ctx = build_upcoming_window_context(store, target_week_offset=0)
    assert ctx.target_week_start == "2026-12-28"
    assert ctx.open_weeknights == 3  # Tue, Wed, Thu (Mon has dishes, Fri is mystery)
    assert ctx.open_weekends == 0
    assert ctx.open_before_mystery == 1
    assert ctx.max_consecutive_non_cook == 3  # Fri, Sat, Sun
    assert ctx.policy_prep_cap_100pct_weeknight is True
    assert ctx.policy_weekend_guest_active is False
    assert ctx.policy_avoid_huge_batch_waste is True
    assert ctx.has_voting_open is True
    assert ctx.non_cooking_counts == {"mystery": 1, "custom": 1, "order_in": 1}
    assert len(ctx.committed_custom_proteins) == 1
    assert ctx.committed_custom_proteins[0].protein_family == "lean_red_meat_pork"
    # Never emit raw non_cooking_label
    assert "Denise" not in json.dumps(ctx.model_dump())
    assert "main-1" in ctx.protected_upcoming_recipe_ids
    assert "side-1" in ctx.protected_upcoming_recipe_ids
    assert "past-main" in ctx.recent_cooked_cooldown_ids
    assert ctx.recent_4wk_protein_counts.get("fish_seafood") == 1
    assert len(ctx.multi_dish_rollups) == 1
    rollup = ctx.multi_dish_rollups[0]
    assert rollup.dish_count == 2
    assert rollup.vf_share > 0.50
    assert rollup.total_protein_g == 39.0
    assert rollup.total_fibre_g == 7.0
    assert rollup.is_self_balanced is True


def test_nudges_extract_crud_and_3_of_10_cap(store: DietitianStore) -> None:
    tags = extract_nudge_tags("Quick sheet pan salmon pasta this week please!")
    assert "fish_seafood" in tags.protein_families
    assert "pasta" in tags.meal_formats
    assert tags.quick_preferred is True
    assert tags.sheet_pan_preferred is True

    nudge = create_nudge(
        store,
        NudgeCreateRequest(note="Quick salmon bowls on the oven sheet pan", scope="next_round"),
    )
    assert nudge.status == "queued"
    listed = list_nudges(store, status="queued")
    assert len(listed.items) == 1
    active = active_nudges_for_round(store)
    assert len(active) == 1
    assert cancel_nudge(store, nudge.nudge_id) is not None
    assert len(active_nudges_for_round(store)) == 0

    # Create active salmon nudge for selector cap test
    active_nudge = create_nudge(
        store, NudgeCreateRequest(note="salmon", scope="next_round", max_slots=3)
    )

    # Seed 10 strong non-salmon diverse recipes + 6 lower-scoring salmon recipes
    cuisines = [
        "Italian", "Mexican", "Thai", "Indian", "Greek",
        "French", "Moroccan", "Japanese", "Korean", "Spanish",
    ]
    formats = [
        "bowl", "taco_texmex", "pasta", "soup_stew", "handheld_wrap",
        "sheet_pan_grill", "skillet_stirfry_curry", "plated_entree", "bowl", "pasta",
    ]
    fams = [
        "plant_legume_soy", "lean_poultry", "blended_plant_animal", "egg_dairy_veg",
        "lean_red_meat_pork", "plant_legume_soy", "lean_poultry", "blended_plant_animal",
        "egg_dairy_veg", "lean_red_meat_pork",
    ]
    for i in range(10):
        _seed_enriched_recipe(
            store,
            recipe_id=f"base-{i}",
            title=f"Base Dish {i}",
            cuisine=cuisines[i],
            meal_format=formats[i],
            protein_family=fams[i],
            score=88.0 - i * 0.5,
        )
    for i in range(6):
        _seed_enriched_recipe(
            store,
            recipe_id=f"salmon-{i}",
            title=f"Salmon Dish {i}",
            cuisine="Nordic",
            meal_format="plated_entree",
            protein_family="fish_seafood",
            score=76.0 - i * 0.2,
        )
    # Seed unsafe recipes that must be blocked by SQL safety gates
    _seed_enriched_recipe(
        store,
        recipe_id="unsafe-custom",
        title="Hazelnut Salad",
        cuisine="French",
        meal_format="bowl",
        protein_family="plant_legume_soy",
        score=99.0,
        supplies=["kiwi fruit"],
    )
    _seed_enriched_recipe(
        store,
        recipe_id="unsafe-fried",
        title="Fried Fish",
        cuisine="British",
        meal_format="plated_entree",
        protein_family="fish_seafood",
        score=99.0,
        is_deep_fried=True,
    )
    _seed_enriched_recipe(
        store,
        recipe_id="unsafe-alcohol",
        title="Wine Chicken",
        cuisine="French",
        meal_format="plated_entree",
        protein_family="lean_poultry",
        score=99.0,
        has_cooking_alcohol=True,
    )
    _seed_enriched_recipe(
        store,
        recipe_id="unsafe-processed",
        title="Bacon Pasta",
        cuisine="Italian",
        meal_format="pasta",
        protein_family="processed_meat",
        score=99.0,
    )

    safety = SqlSafetyFilter(
        custom_exclude_substrings=["kiwi"],
        avoid_alcohol=True,
        avoid_raw_risk=True,
        no_pork=True,
    )
    rubric = AnonymousHouseholdRubric(min_pescatarian_share=0.5)
    window = build_upcoming_window_context(store)

    cands = select_mmr_candidates(store, safety, rubric, window, [active_nudge], limit=24)
    cand_ids = {c.recipe_id for c in cands}
    assert "unsafe-custom" not in cand_ids
    assert "unsafe-fried" not in cand_ids
    assert "unsafe-alcohol" not in cand_ids
    assert "unsafe-processed" not in cand_ids
    assert all(c.pre_nudge_mmr_rank is not None for c in cands)
    assert any(score_nudge_affinity(c, [active_nudge]) > 0 for c in cands)

    ranked14 = rank_deterministic_14(cands, rubric, [active_nudge])
    top10 = ranked14[:10]
    assert len(top10) == 10
    assert sum(1 for c in top10 if c.nudge_elevated) <= 3
    pesc_fams = {"fish_seafood", "plant_legume_soy", "egg_dairy_veg"}
    pesc_count = sum(1 for c in top10 if c.protein_family in pesc_fams)
    assert pesc_count >= 5

    report = evaluate_combinatorial_210(top10)
    assert report.total_subsets == 210
    assert report.pass_rate == 1.0
    assert report.distinct_cuisines >= 5
    assert report.distinct_formats >= 4
    assert report.fish_plant_veg_count >= 5

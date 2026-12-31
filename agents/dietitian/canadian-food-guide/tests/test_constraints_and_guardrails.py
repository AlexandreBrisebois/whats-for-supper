from __future__ import annotations

import json
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pytest

from canadian_food_guide.config import DietitianConfig
from canadian_food_guide.curation.agent import (
    StubOfflineModel,
    build_deterministic_curation_output,
    build_dietitian_agent,
    curate_round,
    explain_recipe,
)
from canadian_food_guide.curation.constraints import (
    assert_zero_sentinel_leakage,
    compile_constraints,
    extract_profile_sentinels,
)
from canadian_food_guide.curation.guardrails import validate_and_publish_round
from canadian_food_guide.curation.prompts import (
    build_curation_system_prompt,
    build_curation_user_prompt,
)
from canadian_food_guide.curation.schemas import (
    CandidateFeatureCard,
    CuratedPick,
    CurationOutput,
    ExtractedNudgeTags,
    FrozenEvalSnapshot,
    NudgeItem,
    UpcomingWindowContext,
)
from canadian_food_guide.db.store import DietitianStore
from canadian_food_guide.family_profile import load_family_profile

SENTINELS = (
    "SENTINEL_PERSON_ALICE_987",
    "SENTINEL_ALLERGY_BRAZILNUT_654",
    "SENTINEL_INTOLERANCE_FRUCTOSE_321",
    "SENTINEL_CONDITION_DYSLIPIDEMIA_111",
    "SENTINEL_NOTE_PRIVATE_DOCTOR_222",
    "SENTINEL_PREF_PICKLED_BEETS_333",
    "SENTINEL_SWAP_OAT_MILK_444",
)


def _write_toml(tmp_path: Path, body: str, name: str = "profile.toml") -> Path:
    path = tmp_path / name
    path.write_text(body, encoding="utf-8")
    return path


def _make_config(tmp_path: Path, *, apply_live: bool = False) -> DietitianConfig:
    return DietitianConfig(
        wfs_mcp_url="http://api:9001/mcp",
        hearth_secret="test-secret",
        agent_id="dietitian.test",
        db_path=tmp_path / "dietitian.duckdb",
        apply_live=apply_live,
        auth_mode="offline_stub",
    )


def _seed_recipes(store: DietitianStore, specs: list[dict[str, Any]]) -> list[CandidateFeatureCard]:
    now = datetime(2026, 12, 31, 12, 0, tzinfo=UTC)
    cards: list[CandidateFeatureCard] = []
    for idx, spec in enumerate(specs, start=1):
        rid = spec["recipe_id"]
        title = spec.get("title", f"Recipe {idx}")
        cuisine = spec.get("cuisine", "Canadian")
        meal_format = spec.get("meal_format", "plated_entree")
        protein_family = spec.get("protein_family", "poultry")
        allergens = spec.get("allergen_tags", [])
        supplies = spec.get("supplies", ["olive oil", "broccoli", "brown rice"])
        rotation_off = spec.get("rotation_human_off", False)
        supper_suitable = spec.get("supper_suitable", True)
        is_deep_fried = spec.get("is_deep_fried", False)
        has_alcohol = spec.get("has_cooking_alcohol", False)
        has_raw = spec.get("has_raw_or_unpasteurized_risk", False)

        store.connection.execute(
            """
            INSERT INTO wfs_recipes (
                id, title, in_language, recipe_cuisine, servings,
                rotation_human_off, supper_suitable, schema_org_json,
                content_hash, synced_at
            ) VALUES (?, ?, 'en', ?, 4.0, ?, ?, '{}', ?, ?)
            """,
            [rid, title, cuisine, rotation_off, supper_suitable, f"hash-{rid}", now],
        )
        for s_ord, s_name in enumerate(supplies, start=1):
            store.connection.execute(
                """
                INSERT INTO recipe_supply_enrichment (
                    recipe_id, ordinal, raw_name, match_method,
                    match_confidence, grams_source, plate_pillar, allergen_flags
                ) VALUES (?, ?, ?, 'exact', 0.95, 'parsed', 'veg_fruit', ?)
                """,
                [rid, s_ord, s_name, allergens if s_ord == 1 else []],
            )
        store.connection.execute(
            """
            INSERT INTO recipe_culinary_enrichment (
                recipe_id, meal_format, is_deep_fried,
                has_cooking_alcohol, has_raw_or_unpasteurized_risk
            ) VALUES (?, ?, ?, ?, ?)
            """,
            [rid, meal_format, is_deep_fried, has_alcohol, has_raw],
        )
        store.connection.execute(
            """
            INSERT INTO recipe_cfg_features (
                recipe_id, content_hash, vf_share, sg_share, pf_share,
                protein_family, effective_protein_g, effective_fibre_g,
                effective_sat_trans_g, effective_sodium_mg,
                intrinsic_balance_score, self_balance_tier,
                allergen_tags, enriched_at
            ) VALUES (?, ?, 0.5, 0.25, 0.25, ?, 28.0, 9.0, 3.0, 420.0, ?, 'balanced', ?, ?)
            """,
            [rid, f"hash-{rid}", protein_family, 100.0 - idx, allergens, now],
        )
        cards.append(
            CandidateFeatureCard(
                recipe_id=rid,
                title=title,
                cuisine=cuisine,
                meal_format=meal_format,
                protein_family=protein_family,
                vf_share=0.5,
                sg_share=0.25,
                pf_share=0.25,
                effective_protein_g=28.0,
                effective_fibre_g=9.0,
                effective_sat_trans_g=3.0,
                effective_sodium_mg=420.0,
                intrinsic_balance_score=100.0 - idx,
                self_balance_tier="balanced",
                allergen_tags=allergens,
                pre_nudge_mmr_rank=idx,
            )
        )
    return cards


def _window_context() -> UpcomingWindowContext:
    return UpcomingWindowContext(
        target_week_start="2027-01-04",
        open_weeknights=4,
        open_weekends=2,
    )


class _FakeMcpClient:
    def __init__(self) -> None:
        self.calls: list[tuple[str, dict[str, Any]]] = []

    def set_suggestions(self, **kwargs: Any) -> dict[str, Any]:
        self.calls.append(("set_suggestions", kwargs))
        return {"ok": True}

    def remove_suggestions(self, **kwargs: Any) -> dict[str, Any]:
        self.calls.append(("remove_suggestions", kwargs))
        return {"ok": True}


class _FailingModel(StubOfflineModel):
    async def structured_output(
        self, output_model: Any, prompt: Any, system_prompt: Any = None, **kwargs: Any
    ):
        raise RuntimeError("429 ResourceExhausted")
        yield {}


def test_compile_constraints_zero_sentinel_leakage_and_custom_excludes(tmp_path: Path) -> None:
    path = _write_toml(
        tmp_path,
        """
schema_version = 1

[household]
language = "fr"
strictness = "heart_healthy"
avoid_alcohol_in_cooking = false

[[members]]
label = "SENTINEL_PERSON_ALICE_987"
age_group = "adult_19_50"
life_stage_flags = ["pregnant"]
dietary_patterns = ["pescatarian"]
eats_supper = "always"

[[members.allergies]]
item = "SENTINEL_ALLERGY_BRAZILNUT_654"
severity = "strict_exclude"

[[members.allergies]]
item = "peanuts"
severity = "strict_exclude"

[[members.intolerances]]
item = "dairy"
severity = "avoid_or_swap"
preferred_swap = "SENTINEL_SWAP_OAT_MILK_444"

[[members.medical_conditions]]
condition = "SENTINEL_CONDITION_DYSLIPIDEMIA_111"
cfg_focus = ["ldl_cholesterol", "hypertension"]
notes = "SENTINEL_NOTE_PRIVATE_DOCTOR_222"

[members.preferences]
likes = ["SENTINEL_PREF_PICKLED_BEETS_333"]
dislikes = ["SENTINEL_INTOLERANCE_FRUCTOSE_321"]

[[members]]
label = "Bob"
age_group = "adult_19_50"
dietary_patterns = []
eats_supper = "always"

[[members]]
label = "Baby"
age_group = "infant_under_2"
""",
    )
    profile = load_family_profile(path)
    sentinels = extract_profile_sentinels(profile)
    assert "SENTINEL_PERSON_ALICE_987" in sentinels
    assert "SENTINEL_ALLERGY_BRAZILNUT_654" in sentinels

    compiled = compile_constraints(profile, weekend_open=True)
    rubric_json = compiled.rubric.model_dump_json()
    assert_zero_sentinel_leakage(json.dumps(list(compiled.rubric.model_dump().values())), profile)
    for s in SENTINELS:
        assert s not in rubric_json

    assert "sentinel_allergy_brazilnut_654" in compiled.sql_safety_filter.custom_exclude_substrings
    assert "peanut" in compiled.sql_safety_filter.excluded_allergen_tags
    assert compiled.sql_safety_filter.avoid_alcohol is True
    assert compiled.sql_safety_filter.avoid_raw_risk is True
    assert "folate_iron_focus" in compiled.rubric.focus_flags
    assert "infant_under_2_out_of_scope" in compiled.rubric.out_of_scope_flags
    assert compiled.rubric.has_separable_dairy_swap is True
    assert compiled.rubric.low_sodium_weekend_active is True
    # Mixed pescatarian + omnivore -> 0.5 share without 100% meat ban
    assert compiled.rubric.min_pescatarian_share == 0.5
    assert compiled.sql_safety_filter.exclude_all_meat is False

    with pytest.raises(ValueError, match="sentinel"):
        assert_zero_sentinel_leakage("leaked SENTINEL_NOTE_PRIVATE_DOCTOR_222", profile)


def test_compile_constraints_weekend_only_and_all_pescatarian(tmp_path: Path) -> None:
    path = _write_toml(
        tmp_path,
        """
schema_version = 1

[[members]]
label = "Parent"
age_group = "adult_19_50"
dietary_patterns = ["pescatarian"]
eats_supper = "always"

[[members]]
label = "WeekendGuest"
age_group = "adult_19_50"
dietary_patterns = ["omnivore"]
eats_supper = "weekends_only"

[[members.allergies]]
item = "shellfish"
severity = "strict_exclude"
""",
    )
    profile = load_family_profile(path)
    weekday_only = compile_constraints(profile, weekend_open=False)
    assert weekday_only.sql_safety_filter.exclude_all_meat is True
    assert "shellfish" not in weekday_only.sql_safety_filter.excluded_allergen_tags

    with_weekend = compile_constraints(profile, weekend_open=True)
    assert with_weekend.sql_safety_filter.exclude_all_meat is False
    assert with_weekend.rubric.min_pescatarian_share == 0.5
    assert "shellfish" in with_weekend.sql_safety_filter.excluded_allergen_tags


def test_prompts_en_and_fr_zero_pii() -> None:
    sys_en = build_curation_system_prompt("en")
    sys_fr = build_curation_system_prompt("fr")
    assert "50/25/25" in sys_en
    assert "50/25/25" in sys_fr
    assert "Canada" in sys_en

    compiled = compile_constraints(None)
    snapshot = FrozenEvalSnapshot(
        target_week_start="2027-01-04",
        rubric=compiled.rubric,
        window_context=_window_context(),
        active_nudge_tags=[ExtractedNudgeTags(protein_families=["fish"])],
        candidates=[CandidateFeatureCard(recipe_id="r1", title="Baked Salmon")],
    )
    prompt = build_curation_user_prompt(snapshot)
    assert "Baked Salmon" in prompt
    assert "fish" in prompt


def test_agent_deterministic_fallback_and_explain(tmp_path: Path) -> None:
    config = _make_config(tmp_path)
    compiled = compile_constraints(None)
    with DietitianStore(config.db_path) as store:
        cards = _seed_recipes(
            store,
            [
                {"recipe_id": f"r{i}", "title": f"Healthy Dish {i}", "cuisine": f"C{i % 4}"}
                for i in range(1, 13)
            ],
        )
        snapshot = FrozenEvalSnapshot(
            target_week_start="2027-01-04",
            rubric=compiled.rubric,
            window_context=_window_context(),
            candidates=cards,
        )
        det = build_deterministic_curation_output(snapshot)
        assert len(det.picks) == 10

        out, mode, model_id = curate_round(config, snapshot, offline_deterministic=True)
        assert len(out.picks) == 10
        assert mode == "offline_deterministic"
        assert model_id == "deterministic-mmr"

        out_fb, mode_fb, _ = curate_round(
            config, snapshot, model=_FailingModel(model_id="bad-gemini")
        )
        assert len(out_fb.picks) == 10
        assert mode_fb == "fallback_deterministic"

        agent = build_dietitian_agent(config, store=store, model=StubOfflineModel())
        assert agent is not None
        explanation = explain_recipe(config, store, "r1", model=StubOfflineModel())
        assert "r1" in explanation or "Healthy Dish 1" in explanation


def test_guardrails_double_gate_shadow_mode_and_upsert_before_prune(tmp_path: Path) -> None:
    config = _make_config(tmp_path, apply_live=False)
    profile_path = _write_toml(
        tmp_path,
        """
schema_version = 1

[household]
avoid_alcohol_in_cooking = true

[[members]]
label = "Alice"
age_group = "adult_19_50"

[[members.allergies]]
item = "brazilnut"
severity = "strict_exclude"
""",
    )
    compiled = compile_constraints(load_family_profile(profile_path))

    specs: list[dict[str, Any]] = [
        {"recipe_id": "bad_alcohol", "title": "Red Wine Stew", "has_cooking_alcohol": True},
        {
            "recipe_id": "bad_custom",
            "title": "Creamy Brazilnut Pasta",
            "supplies": ["brazilnut paste"],
        },
        {"recipe_id": "bad_fried", "title": "Deep Fried Fish", "is_deep_fried": True},
        {"recipe_id": "bad_human_off", "title": "Off Rotation", "rotation_human_off": True},
    ]
    for i in range(1, 16):
        specs.append(
            {
                "recipe_id": f"good_{i:02d}",
                "title": f"Balanced Supper {i:02d}",
                "cuisine": f"Cuisine{i % 5}",
                "protein_family": ["legume", "fish", "poultry", "tofu_soy"][i % 4],
            }
        )

    with DietitianStore(config.db_path) as store:
        cards = _seed_recipes(store, specs)
        snapshot = FrozenEvalSnapshot(
            target_week_start="2027-01-04",
            rubric=compiled.rubric,
            window_context=_window_context(),
            candidates=cards,
        )
        curation_out = CurationOutput(
            picks=[
                CuratedPick(recipe_id="bad_alcohol", rationale="test"),
                CuratedPick(recipe_id="bad_custom", rationale="test"),
                CuratedPick(recipe_id="bad_fried", rationale="test"),
                CuratedPick(recipe_id="bad_human_off", rationale="test"),
                CuratedPick(recipe_id="unknown_id", rationale="test"),
                CuratedPick(recipe_id="good_01", rationale="ok"),
                CuratedPick(recipe_id="good_01", rationale="dup"),
            ]
        )
        fake_mcp = _FakeMcpClient()
        nudge = NudgeItem(
            nudge_id="n1",
            created_at=datetime.now(UTC).isoformat(),
            note="More fish this week",
            scope="next_round",
            extracted_tags=ExtractedNudgeTags(protein_families=["fish"]),
            status="queued",
        )
        store.connection.execute(
            """
            INSERT INTO operator_nudges (
                nudge_id, created_at, note, scope, max_slots, extracted_tags_json, status
            ) VALUES ('n1', ?, 'More fish this week', 'next_round', 3, ?, 'queued')
            """,
            [datetime.now(UTC), nudge.extracted_tags.model_dump_json()],
        )

        # Shadow mode: zero MCP writes
        shadow = validate_and_publish_round(
            store,
            config,
            cards,
            curation_out,
            compiled,
            snapshot,
            trigger_kind="manual_run",
            t4_action="refresh",
            llm_mode="offline_deterministic",
            model_id="deterministic-mmr",
            mcp_client=fake_mcp,
            nudge_items=[nudge],
        )
        assert shadow.applied_to_mcp is False
        assert fake_mcp.calls == []
        assert len(shadow.boosts) == 10
        assert [b.priority for b in shadow.boosts] == list(range(1, 11))
        assert all(b.slot_kind == "boost" for b in shadow.boosts)
        assert len(shadow.reserves) == 4
        boost_ids = {b.recipe_id for b in shadow.boosts}
        assert not (
            boost_ids & {"bad_alcohol", "bad_custom", "bad_fried", "bad_human_off", "unknown_id"}
        )
        nudge_status = store.connection.execute(
            "SELECT status FROM operator_nudges WHERE nudge_id = 'n1'"
        ).fetchone()
        assert nudge_status and nudge_status[0] == "consumed"

        # Seed a stale active suggestion + an overlapping one
        now = datetime.now(UTC)
        store.connection.execute(
            """
            INSERT INTO wfs_active_suggestions (recipe_id, intent, priority, synced_at)
            VALUES ('stale_99', 'boost', 5, ?), ('good_01', 'boost', 1, ?)
            """,
            [now, now],
        )

        # Live mode: upsert-first, then prune stale only
        live = validate_and_publish_round(
            store,
            config,
            cards,
            curation_out,
            compiled,
            snapshot,
            trigger_kind="manual_run",
            t4_action="refresh",
            llm_mode="offline_deterministic",
            model_id="deterministic-mmr",
            apply_override=True,
            mcp_client=fake_mcp,
        )
        assert live.applied_to_mcp is True
        assert [c[0] for c in fake_mcp.calls] == ["set_suggestions", "remove_suggestions"]
        set_payload = fake_mcp.calls[0][1]
        assert len(set_payload["items"]) == 10
        assert set_payload["ttlSeconds"] == 604800
        assert [item["priority"] for item in set_payload["items"]] == list(range(1, 11))
        remove_payload = fake_mcp.calls[1][1]
        assert remove_payload["recipeIds"] == ["stale_99"]

        # Verify frozen_eval_snapshot_json is valid JSON
        row = store.connection.execute(
            "SELECT frozen_eval_snapshot_json FROM suggestion_rounds WHERE round_id = ?",
            [live.round_id],
        ).fetchone()
        assert row is not None
        parsed_snap = json.loads(row[0])
        assert parsed_snap["target_week_start"] == "2027-01-04"


def test_mode_b_canonical_allergen_and_protein_gates_and_round_metadata(tmp_path: Path) -> None:
    from canadian_food_guide.enrichment.culinary import extract_supply_allergens

    config = _make_config(tmp_path, apply_live=False)
    profile_path = _write_toml(
        tmp_path,
        """
schema_version = 1

[[members]]
label = "Dana"
age_group = "adult_19_50"
dietary_patterns = ["no_pork"]

[[members.allergies]]
item = "dairy"
severity = "strict_exclude"

[[members.allergies]]
item = "gluten"
severity = "strict_exclude"
""",
    )
    compiled = compile_constraints(load_family_profile(profile_path))
    assert "dairy_lactose" in compiled.sql_safety_filter.excluded_allergen_tags
    assert "wheat_gluten" in compiled.sql_safety_filter.excluded_allergen_tags
    assert "dairy_lactose" in extract_supply_allergens("cheddar cheese")
    assert "wheat_gluten" in extract_supply_allergens("wheat flour")

    specs: list[dict[str, Any]] = [
        {"recipe_id": "bad_dairy", "title": "Cheese Tart", "allergen_tags": ["dairy_lactose"]},
        {"recipe_id": "bad_gluten", "title": "Wheat Pasta", "allergen_tags": ["wheat_gluten"]},
        {
            "recipe_id": "bad_pork",
            "title": "Pork Roast",
            "protein_family": "lean_red_meat_pork",
            "allergen_tags": ["pork"],
        },
    ]
    for i in range(1, 13):
        specs.append({
            "recipe_id": f"ok_{i:02d}",
            "title": f"Safe Supper {i:02d}",
            "protein_family": "plant_legume_soy" if i % 2 else "fish_seafood",
        })

    with DietitianStore(config.db_path) as store:
        store.set_meta("plan_state_fingerprint", "fp-mode-b", now=datetime.now(UTC))
        cards = _seed_recipes(store, specs)
        snap = FrozenEvalSnapshot(
            target_week_start="2027-01-04",
            rubric=compiled.rubric,
            window_context=_window_context(),
            candidates=cards,
        )
        out = CurationOutput(
            picks=[
                CuratedPick(recipe_id="bad_dairy", rationale="x"),
                CuratedPick(recipe_id="bad_gluten", rationale="x"),
                CuratedPick(recipe_id="bad_pork", rationale="x"),
                CuratedPick(recipe_id="ok_01", rationale="ok"),
            ]
        )
        # Dry run writes zero rows to suggestion_rounds
        dry = validate_and_publish_round(
            store, config, cards, out, compiled, snap,
            trigger_kind="preview_dry_run", t4_action="PREVIEW",
            llm_mode="offline_deterministic", model_id="stub",
        )
        assert dry.applied_to_mcp is False
        assert store.connection.execute("SELECT COUNT(*) FROM suggestion_rounds").fetchone()[0] == 0

        # Live round persists plan_state_fingerprint, published_at, and expires_at
        fake_mcp = _FakeMcpClient()
        live = validate_and_publish_round(
            store, config, cards, out, compiled, snap,
            trigger_kind="tick", t4_action="FULL_REFRESH",
            llm_mode="offline_deterministic", model_id="stub",
            apply_override=True, mcp_client=fake_mcp,
        )
        boost_ids = {b.recipe_id for b in live.boosts}
        assert boost_ids.isdisjoint({"bad_dairy", "bad_gluten", "bad_pork"})
        fp = store.connection.execute(
            "SELECT plan_state_fingerprint FROM suggestion_rounds WHERE round_id = ?",
            [live.round_id],
        ).fetchone()
        assert fp and fp[0] == "fp-mode-b"
        ts = store.connection.execute(
            "SELECT published_at, expires_at FROM suggestion_round_items "
            "WHERE round_id = ? AND slot_kind = 'boost' LIMIT 1",
            [live.round_id],
        ).fetchone()
        assert ts and ts[0] is not None and ts[1] is not None

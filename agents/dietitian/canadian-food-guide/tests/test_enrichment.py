from __future__ import annotations

import json
from datetime import UTC, datetime
from pathlib import Path

import pytest

from canadian_food_guide.db.store import DietitianStore
from canadian_food_guide.enrichment.cnf_matcher import CnfMatcher, norm_text, singular_token
from canadian_food_guide.enrichment.culinary import (
    classify_plate_pillar,
    extract_culinary_profile,
    extract_supply_allergens,
)
from canadian_food_guide.enrichment.features_sql import enrich_recipes, get_recipe_enrichment

CNF_DIR = Path(__file__).resolve().parent.parent / "docs" / "cnf_fcen_all-files-data_2026"


def _load_cnf_tables(store: DietitianStore) -> None:
    conn = store.connection
    conn.execute("CREATE SCHEMA IF NOT EXISTS cnf")
    conn.execute(
        f"CREATE TABLE cnf.food_name AS SELECT * FROM read_csv_auto('{CNF_DIR / 'Food_Name.csv'}')"
    )
    conn.execute(
        "CREATE TABLE cnf.nutrient_amount AS "
        f"SELECT * FROM read_csv_auto('{CNF_DIR / 'Nutrient_Amount.csv'}')"
    )
    conn.execute(
        "CREATE TABLE cnf.measure_name AS "
        f"SELECT * FROM read_csv_auto('{CNF_DIR / 'Measure_Name.csv'}')"
    )
    conn.execute(
        "CREATE TABLE cnf.measure_weight_conversion AS "
        f"SELECT * FROM read_csv_auto('{CNF_DIR / 'Measure_Weight_Conversion.csv'}')"
    )


def _insert_recipe(
    store: DietitianStore,
    *,
    recipe_id: str,
    title: str,
    supplies: list[tuple[str, float | None, str | None]],
    cuisine: str = "Canadian",
    language: str = "en",
    servings: float = 2.0,
    total_minutes: int | None = 30,
    card_protein_g: float | None = None,
    card_fibre_g: float | None = None,
    card_sat_fat_g: float | None = None,
    card_sodium_mg: float | None = None,
    instructions: list[str] | None = None,
    tools: list[str] | None = None,
    content_hash: str = "hash-1",
    is_vegetarian: bool = False,
) -> None:
    now = datetime(2026, 12, 31, 12, 0, tzinfo=UTC)
    schema_org = {
        "name": title,
        "inLanguage": language,
        "recipeCuisine": cuisine,
        "recipeYield": f"{int(servings)} servings",
        "supply": [
            {
                "name": raw_name,
                "requiredQuantity": (
                    {"value": qv, "unitText": qu} if qv is not None else None
                ),
            }
            for raw_name, qv, qu in supplies
        ],
        "recipeInstructions": [{"text": t} for t in (instructions or [])],
        "tool": [{"name": t} for t in (tools or [])],
        "suitableForDiet": ["https://schema.org/VegetarianDiet"] if is_vegetarian else [],
    }
    store.connection.execute(
        """
        INSERT INTO wfs_recipes (
            id, updated_at, title, in_language, recipe_cuisine, servings,
            total_minutes, is_discoverable, cooked_suppressed, rotation_human_off,
            supper_suitable, rating, is_vegetarian_tag, suitable_for_diet_json,
            card_protein_g, card_fibre_g, card_sat_fat_g, card_sodium_mg,
            schema_org_json, content_hash, synced_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, TRUE, FALSE, FALSE, TRUE, 3, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        [
            recipe_id,
            now,
            title,
            language,
            cuisine,
            servings,
            total_minutes,
            is_vegetarian,
            json.dumps(schema_org["suitableForDiet"]),
            card_protein_g,
            card_fibre_g,
            card_sat_fat_g,
            card_sodium_mg,
            json.dumps(schema_org),
            content_hash,
            now,
        ],
    )
    for idx, (raw_name, qv, qu) in enumerate(supplies):
        store.connection.execute(
            "INSERT INTO wfs_recipe_supplies VALUES (?, ?, ?, ?, ?)",
            [recipe_id, idx, raw_name, qv, qu],
        )


@pytest.fixture()
def store_with_cnf(tmp_path: Path) -> DietitianStore:
    store = DietitianStore(tmp_path / "enrichment.duckdb")
    store.open()
    _load_cnf_tables(store)
    yield store
    store.close()


def test_norm_and_singular_helpers() -> None:
    assert norm_text("Œufs à la crème «frites»") == "oeufs a la creme frites"
    assert norm_text("Pâtes d’épeautre & æther") == "pates d epeautre aether"
    assert singular_token("tomates") == "tomate"
    assert singular_token("berries") == "berry"
    assert singular_token("poireaux") == "poireal"
    assert singular_token("pois") == "pois"


def test_cnf_matcher_pins_guards_and_units(store_with_cnf: DietitianStore) -> None:
    matcher = CnfMatcher(store_with_cnf)

    salmon, method, conf = matcher.match("Filets de saumon")
    assert salmon is not None
    assert salmon["grp"] == 15
    assert method == "pin"
    assert conf == 0.98
    g, src = matcher.estimate_grams("Filets de saumon", 2, None, salmon)
    assert g == 300.0
    assert src == "culinary_piece_hint"

    honey, method, _ = matcher.match("Honey")
    assert honey is not None and honey["grp"] == 19 and method == "pin"

    walnuts, method, _ = matcher.match("Walnuts")
    assert walnuts is not None and walnuts["grp"] == 12 and method == "pin"

    tomate_sec, _, _ = matcher.match("Tomates séchées")
    assert tomate_sec is not None
    g_sec, _ = matcher.estimate_grams("Tomates séchées", 6, None, tomate_sec)
    assert g_sec == 24.0

    wonton, _, _ = matcher.match("Pâte à wonton")
    assert wonton is not None
    g_wonton, _ = matcher.estimate_grams("Pâte à wonton", 26, None, wonton)
    assert g_wonton == 208.0

    miso, _, _ = matcher.match("Pâte de miso blanche")
    assert miso is not None and "miso" in miso["en_n"]

    almond_milk, method, _ = matcher.match("Lait d'amande non sucré")
    assert almond_milk is not None and "beverage" in almond_milk["en_n"] and method == "pin"

    coco_milk, method, _ = matcher.match("Coconut milk")
    assert coco_milk is not None and "coconut milk" in coco_milk["en_n"] and method == "pin"

    rice, _, _ = matcher.match("Riz basmati")
    g_unitless, src_u = matcher.estimate_grams("Riz basmati", 180, None, rice)
    assert g_unitless == 180.0
    assert src_u == "unitless_gram_guard"

    skip_item, skip_method, _ = matcher.match("Sel et poivre")
    assert skip_item is None and skip_method == "pantry_skip"


def test_culinary_allergens_vinegar_spice_and_fried() -> None:
    assert "alcohol" not in extract_supply_allergens("Red wine vinegar")
    assert "alcohol" not in extract_supply_allergens("Vinaigre de vin rouge")
    assert "alcohol" not in extract_supply_allergens("Vinaigre balsamique")
    assert "alcohol" not in extract_supply_allergens("Mulled wine spice blend")
    assert "alcohol" not in extract_supply_allergens("Épices à vin")
    assert "alcohol" in extract_supply_allergens("Vin blanc sec")
    assert "alcohol" in extract_supply_allergens("Cooking wine")
    assert "alcohol" in extract_supply_allergens("Mirin")
    assert "shellfish" in extract_supply_allergens("Crevettes géantes")
    assert "peanut" in extract_supply_allergens("Beurre d'arachide")

    p_katsu = extract_culinary_profile("Pork Katsu Bowl", {"recipeInstructions": []})
    assert p_katsu["is_deep_fried"] is True
    assert p_katsu["meal_format"] == "bowl"

    p_quoted = extract_culinary_profile(
        "Poissons et «frites» au four", {"recipeInstructions": [{"text": "Bake on a sheet"}]}
    )
    assert p_quoted["is_deep_fried"] is False

    p_frite = extract_culinary_profile(
        "Escalopes de poulet frites", {"recipeInstructions": [{"text": "Frire dans l'huile"}]}
    )
    assert p_frite["is_deep_fried"] is True

    p_frittata = extract_culinary_profile(
        "Spinach Frittata", {"recipeInstructions": [{"text": "Bake in oven"}]}
    )
    assert p_frittata["is_deep_fried"] is False

    p_taco = extract_culinary_profile(
        "Spicy Fish Tacos with Sour Cream",
        {"recipeInstructions": [{"text": "Serve jalapeno and sour cream on the side."}]},
    )
    assert p_taco["meal_format"] == "taco_texmex"
    assert p_taco["is_deconstructable_family"] is True
    assert p_taco["has_separable_spice"] is True
    assert p_taco["has_separable_dairy"] is True


def test_plate_pillar_classification(store_with_cnf: DietitianStore) -> None:
    matcher = CnfMatcher(store_with_cnf)
    spinach, _, _ = matcher.match("Épinards")
    carrot, _, _ = matcher.match("Carottes")
    quinoa, _, _ = matcher.match("Quinoa")
    salmon, _, _ = matcher.match("Saumon")
    tofu, _, _ = matcher.match("Tofu")

    assert classify_plate_pillar(norm_text("Épinards"), spinach) == "produce_dark_green"
    assert classify_plate_pillar(norm_text("Carottes"), carrot) == "produce_orange"
    assert classify_plate_pillar(norm_text("Quinoa"), quinoa) == "grain_intact_whole"
    assert classify_plate_pillar(norm_text("Saumon"), salmon) == "protein_fish_seafood"
    assert classify_plate_pillar(norm_text("Tofu"), tofu) == "protein_legume_soy"


def test_enrich_recipes_incremental_and_greatest_fop(store_with_cnf: DietitianStore) -> None:
    _insert_recipe(
        store_with_cnf,
        recipe_id="rec-salmon-bowl",
        title="Salmon Quinoa Broccoli Bowl",
        supplies=[
            ("Saumon", 300, "g"),
            ("Brocoli", 250, "g"),
            ("Carottes", 150, "g"),
            ("Quinoa", 120, "g"),
            ("Huile d'olive", 15, "ml"),
            ("Citron", 1, None),
            ("Sel et poivre", 1, "pincée"),
        ],
        card_fibre_g=12.0,
        card_sat_fat_g=6.8,
        card_sodium_mg=750.0,
        content_hash="v1",
    )
    _insert_recipe(
        store_with_cnf,
        recipe_id="rec-blended",
        title="Beef and Lentil Skillet",
        supplies=[
            ("Boeuf haché", 250, "g"),
            ("Lentilles", 200, "g"),
            ("Épinards", 150, "g"),
            ("Tomate", 200, "g"),
            ("Riz brun", 120, "g"),
        ],
        content_hash="v1",
    )
    _insert_recipe(
        store_with_cnf,
        recipe_id="rec-two-pillar",
        title="Simple Chicken Breast",
        supplies=[
            ("Poitrine de poulet", 350, "g"),
            ("Riz", 160, "g"),
            ("Huile d'olive", 10, "ml"),
        ],
        content_hash="v1",
    )

    summary1 = enrich_recipes(store_with_cnf)
    assert summary1.recipes_total == 3
    assert summary1.recipes_enriched == 3
    assert summary1.recipes_skipped == 0
    assert summary1.match_rate == 1.0

    salmon_enr = get_recipe_enrichment(store_with_cnf, "rec-salmon-bowl")
    assert salmon_enr is not None
    assert salmon_enr.protein_family == "fish_seafood"
    assert salmon_enr.effective_fibre_g == 12.0
    assert salmon_enr.effective_sat_trans_g == 6.8
    assert salmon_enr.effective_sodium_mg == 750.0
    assert salmon_enr.fop_sodium_pass is False
    assert salmon_enr.fop_sat_fat_pass is False
    assert salmon_enr.self_balance_tier == "tier2_practical"

    blended_enr = get_recipe_enrichment(store_with_cnf, "rec-blended")
    assert blended_enr is not None
    assert blended_enr.protein_family == "blended_plant_animal"

    two_p = store_with_cnf.connection.execute(
        "SELECT self_balance_tier, missing_plate_pillar "
        "FROM recipe_cfg_features WHERE recipe_id = ?",
        ["rec-two-pillar"],
    ).fetchone()
    assert two_p is not None
    assert two_p[0] == "tier3_two_pillar"
    assert two_p[1] == "add_veg_side"

    # Incremental second run skips unchanged hashes
    summary2 = enrich_recipes(store_with_cnf)
    assert summary2.recipes_enriched == 0
    assert summary2.recipes_skipped == 3

    # Force re-enriches all
    summary3 = enrich_recipes(store_with_cnf, force=True)
    assert summary3.recipes_enriched == 3

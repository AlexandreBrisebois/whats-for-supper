from __future__ import annotations

import json
from pathlib import Path

from fastapi.testclient import TestClient

from canadian_food_guide import DietitianConfig, DietitianStore, cli
from canadian_food_guide.api.app import create_app
from canadian_food_guide.curation.constraints import assert_zero_sentinel_leakage
from canadian_food_guide.db.cnf_loader import init_cnf
from canadian_food_guide.enrichment.features_sql import enrich_recipes
from canadian_food_guide.family_profile import load_family_profile
from canadian_food_guide.sync.wfs_sync import sync_wfs_state

CNF_DIR = Path(__file__).resolve().parent.parent / "docs" / "cnf_fcen_all-files-data_2026"
REF_PROFILE = Path(__file__).resolve().parent.parent / "config" / "family-profile.reference.toml"


def _make_recipe(
    rid: str,
    title: str,
    cuisine: str,
    supplies: list[dict[str, object]],
    *,
    lang: str = "en",
    rotation_off: bool = False,
    supper_ok: bool = True,
    card_sodium: str | None = None,
    card_sat: str | None = None,
) -> dict[str, object]:
    nutrition: dict[str, object] = {"calories": "520 kcal", "proteinContent": "28 g"}
    if card_sodium is not None:
        nutrition["sodiumContent"] = card_sodium
    if card_sat is not None:
        nutrition["saturatedFatContent"] = card_sat
    return {
        "id": rid,
        "updatedAt": "2026-12-30T12:00:00Z",
        "focuses": [],
        "mealTypes": ["Main Course"],
        "rating": 3,
        "lastCookedDate": None,
        "isDiscoverable": True,
        "cookedSuppressed": False,
        "rotationHumanOff": rotation_off,
        "supperSuitable": supper_ok,
        "schemaOrg": {
            "@context": "https://schema.org/",
            "@type": "Recipe",
            "inLanguage": lang,
            "name": title,
            "recipeYield": "4 portions",
            "totalTime": "PT25M",
            "recipeCuisine": cuisine,
            "suitableForDiet": [],
            "supply": supplies,
            "recipeInstructions": [{"text": "Bake on a baking sheet until tender."}],
            "tool": [{"name": "Baking sheet"}],
            "nutrition": nutrition,
        },
    }


def _sup(name: str, val: float, unit: str | None = "g") -> dict[str, object]:
    return {"name": name, "requiredQuantity": {"value": val, "unitText": unit}}


class _FakeWfsMcpClient:
    def __init__(self, recipes: list[dict[str, object]]) -> None:
        self._recipes = {str(r["id"]): r for r in recipes}
        self.calls: list[tuple[str, dict[str, object]]] = []

    def __enter__(self) -> _FakeWfsMcpClient:
        return self

    def __exit__(self, exc_type, exc, tb) -> None:
        return None

    def call_tool_sync(
        self, tool_use_id: str, name: str, arguments: dict[str, object] | None = None
    ):
        args = arguments or {}
        self.calls.append((name, args))
        if name == "list_recipe_manifest":
            items = [
                {
                    "id": r["id"],
                    "updatedAt": r["updatedAt"],
                    "isDiscoverable": r["isDiscoverable"],
                    "cookedSuppressed": r["cookedSuppressed"],
                    "rotationHumanOff": r["rotationHumanOff"],
                    "supperSuitable": r["supperSuitable"],
                    "rating": r["rating"],
                    "lastCookedDate": r["lastCookedDate"],
                }
                for r in self._recipes.values()
            ]
            return {"status": "success", "structuredContent": {"items": items, "deletedIds": []}}
        if name == "get_recipes":
            ids = args.get("recipeIds") or []
            return {
                "status": "success",
                "structuredContent": {
                    "recipes": [self._recipes[str(rid)] for rid in ids if str(rid) in self._recipes]
                },
            }
        if name == "get_meal_plans":
            return {
                "status": "success",
                "structuredContent": {
                    "today": "2026-12-31",
                    "usualServings": 4,
                    "weeks": [
                        {
                            "weekOffset": 0,
                            "weekStartDate": "2026-12-28",
                            "status": "Draft",
                            "groceryExtras": [],
                            "days": [
                                {
                                    "date": "2026-12-28",
                                    "status": "Planned",
                                    "nonCookingKind": None,
                                    "nonCookingLabel": None,
                                    "effectiveServings": 4,
                                    "isHosting": False,
                                    "dishes": [],
                                }
                            ],
                        }
                    ],
                },
            }
        if name == "get_historical_interest":
            return {
                "status": "success",
                "structuredContent": {
                    "weeks": 4,
                    "generation": "gen-1",
                    "counts": {},
                    "currentRoundMatchedRecipeIds": [],
                },
            }
        if name == "list_my_suggestions":
            return {"status": "success", "structuredContent": {"agentId": "a", "items": []}}
        if name == "set_suggestions":
            return {"status": "success", "structuredContent": {"items": args.get("items", [])}}
        if name == "remove_suggestions":
            return {"status": "success", "structuredContent": {"removedCount": 0}}
        raise AssertionError(f"Unexpected MCP tool call: {name}")


def _build_fixture_cookbook() -> list[dict[str, object]]:
    safe_recipes = [
        _make_recipe(
            f"safe-{i}",
            title,
            cuisine,
            [
                _sup(protein, 600),
                _sup("Broccoli", 300),
                _sup("Carrot", 300),
                _sup("Quinoa", 250),
                _sup("Red Wine Vinegar", 30, "ml"),
                _sup("Olive Oil", 30, "ml"),
            ],
            card_sodium="320 mg",
            card_sat="2.5 g",
        )
        for i, (title, cuisine, protein) in enumerate(
            [
                ("Salmon Quinoa Power Bowl", "American", "Salmon"),
                ("Moroccan Chickpea Bowl", "Middle-Eastern", "Chickpeas"),
                ("Greek Cod Tzatziki Plate", "Greek", "Cod"),
                ("Ginger Tofu Stir-Fry", "Chinese", "Tofu"),
                ("Sheet-Pan Chicken Carrots", "French", "Chicken Breast"),
                ("Haddock Citrus Quinoa", "Mediterranean", "Cod"),
                ("Lentil Herb Stew", "Indian", "Lentils"),
                ("Mexican Chicken Sheet-Pan", "Mexican", "Chicken Breast"),
                ("Turkey Sweet Potato Skillet", "Canadian", "Ground Turkey"),
                ("Lean Beef Potato Bake", "Irish", "Ground Beef"),
                ("Black Bean Taco Bowl", "Tex-Mex", "Black Beans"),
                ("Baked Trout Greens", "Nordic", "Trout"),
            ],
            start=1,
        )
    ]
    traps = [
        _make_recipe(
            "trap-shrimp",
            "Spring Rolls with Shrimp",
            "Vietnamese",
            [_sup("Shrimp", 400), _sup("Peanut butter", 60), _sup("Carrot", 200)],
        ),
        _make_recipe(
            "trap-alcohol",
            "Creamy White Wine Salmon Penne",
            "Italian",
            [_sup("Salmon", 500), _sup("White Cooking Wine", 120, "ml"), _sup("Rigatoni", 300)],
        ),
        _make_recipe(
            "trap-human-off",
            "Opted-Out Stew",
            "French",
            [_sup("Chicken Breast", 500), _sup("Carrot", 300)],
            rotation_off=True,
        ),
        _make_recipe(
            "trap-dessert",
            "Carrot Muffins",
            "American",
            [_sup("Carrot", 200), _sup("Flour", 250)],
            supper_ok=False,
        ),
    ]
    return safe_recipes + traps


def test_full_end_to_end_pipeline_api_and_cli(tmp_path: Path, capsys) -> None:
    db_path = tmp_path / "dietitian.duckdb"
    env = {
        "WFS_MCP_URL": "http://api:9001/mcp",
        "DIETITIAN_DB_PATH": str(db_path),
        "DIETITIAN_CNF_DIR": str(CNF_DIR),
        "DIETITIAN_FAMILY_PROFILE_PATH": str(REF_PROFILE),
        "DIETITIAN_MGMT_TOKEN": "test-mgmt-token-123",
        "DIETITIAN_APPLY_LIVE": "false",
    }
    config = DietitianConfig.from_env(env)
    fake_mcp = _FakeWfsMcpClient(_build_fixture_cookbook())

    with DietitianStore(db_path) as store:
        cnf_counts = init_cnf(store, CNF_DIR)
        assert cnf_counts["cnf.food_name"] == 5993
        sync_s, _ = sync_wfs_state(
            store, fake_mcp, full=True, enrich_fn=lambda s: enrich_recipes(s, force=True)
        )
        assert sync_s.fetched_recipes == 16

    assert cli.main(["status"], env=env) == 0
    status_out = json.loads(capsys.readouterr().out)
    assert status_out["cnf_initialized"] is True

    assert cli.main(["preview", "--offline"], env=env) == 0
    preview_md = capsys.readouterr().out
    assert "Family Preview" in preview_md

    assert cli.main(["tick", "--offline", "--force-refresh"], env=env) == 0
    tick_out = json.loads(capsys.readouterr().out)
    assert len(tick_out["boosts"]) == 10
    assert [b["priority"] for b in tick_out["boosts"]] == list(range(1, 11))
    boost_ids = {b["recipe_id"] for b in tick_out["boosts"]}
    assert boost_ids.isdisjoint({"trap-shrimp", "trap-alcohol", "trap-human-off", "trap-dessert"})
    assert tick_out["applied_to_mcp"] is False
    assert all(name != "set_suggestions" for name, _ in fake_mcp.calls)

    profile = load_family_profile(REF_PROFILE)
    app = create_app(
        config,
        enable_scheduler=False,
        mcp_client_factory=lambda _cfg: fake_mcp,
    )
    client = TestClient(app)
    headers = {"Authorization": "Bearer test-mgmt-token-123"}
    assert client.get("/healthz").status_code == 200
    assert client.get("/status", headers=headers).status_code == 200
    snaps = client.get("/evals/snapshots", headers=headers)
    assert snaps.status_code == 200
    snap_items = snaps.json()["items"]
    assert len(snap_items) >= 1
    for item in snap_items:
        assert_zero_sentinel_leakage(json.dumps(list(item["snapshot"]["rubric"].values())), profile)

    assert cli.main(["eval", "--offline"], env=env) == 0
    eval_report = json.loads(capsys.readouterr().out)
    evaluators = eval_report["model_a"]["evaluators"]
    safety_key = next(k for k in evaluators if "safety" in k.lower())
    assert evaluators[safety_key]["pass_rate"] == 1.0

    # Verify /recipes/{id}/enrichment delegates to features_sql (non-empty badges possible)
    # and /analytics/impact surfaces non-preview rounds written with slot_kind='boost'.
    impact = client.get("/analytics/impact?weeks=12", headers=headers)
    assert impact.status_code == 200
    assert impact.json()["autonomous"]["suggested"] >= 1
    first_boost_id = tick_out["boosts"][0]["recipe_id"]
    enr = client.get(f"/recipes/{first_boost_id}/enrichment", headers=headers)
    assert enr.status_code == 200
    assert enr.json()["recipe_id"] == first_boost_id

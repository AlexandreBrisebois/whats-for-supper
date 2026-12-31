from __future__ import annotations

from collections.abc import Sequence
from typing import Any

from strands import Agent, tool
from strands.models.model import Model

from canadian_food_guide.config import DietitianConfig
from canadian_food_guide.curation.prompts import build_curation_system_prompt
from canadian_food_guide.db.store import DietitianStore


def _make_read_only_tools(store: DietitianStore) -> list[Any]:
    @tool
    def ping_store() -> dict[str, Any]:
        """Verify local DuckDB connectivity and heartbeat metadata."""
        return store.verify_health()

    @tool
    def get_recipe_xray(recipe_id: str) -> dict[str, Any]:
        """Inspect CFG plate shares, nutrients, badges, and supplies for one recipe."""
        row = store.connection.execute(
            """
            SELECT r.id, r.title, r.recipe_cuisine, f.vf_share, f.sg_share, f.pf_share,
                   f.protein_family, f.effective_protein_g, f.effective_fibre_g,
                   f.effective_sat_trans_g, f.effective_sodium_mg, f.self_balance_tier
            FROM wfs_recipes r LEFT JOIN recipe_cfg_features f ON f.recipe_id = r.id
            WHERE r.id = ?
            """,
            [recipe_id],
        ).fetchone()
        if not row:
            return {"found": False, "recipe_id": recipe_id}
        supplies = store.connection.execute(
            """
            SELECT raw_name, plate_pillar, match_method, estimated_grams
            FROM recipe_supply_enrichment WHERE recipe_id = ? ORDER BY ordinal LIMIT 25
            """,
            [recipe_id],
        ).fetchall()
        keys = (
            "recipe_id", "title", "cuisine", "vf_share", "sg_share", "pf_share",
            "protein_family", "effective_protein_g", "effective_fibre_g",
            "effective_sat_trans_g", "effective_sodium_mg", "self_balance_tier",
        )
        return {
            "found": True,
            **dict(zip(keys, row, strict=True)),
            "supplies": [
                {
                    "raw_name": s[0], "plate_pillar": s[1],
                    "match_method": s[2], "estimated_grams": s[3],
                }
                for s in supplies
            ],
        }

    @tool
    def query_cnf_food(query: str) -> dict[str, Any]:
        """Search local Canadian Nutrient File food names (up to 10 matches)."""
        if not store.is_cnf_initialized():
            return {"initialized": False, "matches": []}
        rows = store.connection.execute(
            "SELECT food_code, food_description FROM cnf.food_name "
            "WHERE lower(food_description) LIKE ? LIMIT 10",
            [f"%{query.strip().lower()}%"],
        ).fetchall()
        return {
            "initialized": True,
            "matches": [{"food_code": int(r[0]), "description": str(r[1])} for r in rows],
        }

    return [ping_store, get_recipe_xray, query_cnf_food]


def build_dietitian_agent(
    config: DietitianConfig,
    *,
    store: DietitianStore,
    tools: Sequence[Any] | None = None,
    model: Model | None = None,
) -> Agent:
    from canadian_food_guide.curation.agent import StubOfflineModel

    registered_tools = _make_read_only_tools(store)
    if tools:
        registered_tools.extend(tools)
    return Agent(
        name=config.agent_id,
        model=model if model is not None else StubOfflineModel(),
        tools=registered_tools,
        system_prompt=build_curation_system_prompt("en"),
        callback_handler=None,
    )


def explain_recipe(
    config: DietitianConfig,
    store: DietitianStore,
    recipe_id: str,
    *,
    model: Model | None = None,
) -> str:
    """Explain a recipe's CFG balance using read-only DuckDB/CNF tools."""
    from canadian_food_guide.curation.agent import StubOfflineModel, build_gemini_model

    active_model = (
        model
        if model is not None
        else (
            StubOfflineModel()
            if config.auth_mode == "offline_stub" or not config.gemini_api_key
            else build_gemini_model(config)
        )
    )
    if isinstance(active_model, StubOfflineModel):
        row = store.connection.execute(
            "SELECT title FROM wfs_recipes WHERE id = ?", [recipe_id]
        ).fetchone()
        title = row[0] if row else recipe_id
        return f"{title} ({recipe_id}): offline CFG explanation unavailable without Gemini key."
    agent = build_dietitian_agent(config, store=store, model=active_model)
    try:
        return str(
            agent(
                f"Use get_recipe_xray for recipe_id={recipe_id!r} and explain it warmly "
                "under 2019+ CFG."
            )
        )
    except Exception:
        return f"Unable to generate live explanation for {recipe_id}."

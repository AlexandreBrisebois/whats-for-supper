from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Any

from canadian_food_guide.config import DietitianConfig
from canadian_food_guide.curation.round_store import (
    persist_round,
    publish_live_mcp,
    update_round_audit,
)
from canadian_food_guide.curation.schemas import (
    CandidateFeatureCard,
    CombinatorialBalanceReport,
    CompiledConstraints,
    CurationOutput,
    FrozenEvalSnapshot,
    NudgeItem,
    RoundDetail,
    RoundItemDetail,
    SqlSafetyFilter,
)
from canadian_food_guide.db.store import DietitianStore
from canadian_food_guide.enrichment.selector import evaluate_combinatorial_210

_MEAT_FAMILIES = frozenset({
    "lean_poultry", "lean_red_meat_pork", "blended_plant_animal", "processed_meat",
    "beef", "pork", "poultry", "lamb",
})
_FISH_FAMILIES = frozenset({"fish_seafood", "fish", "shellfish", "seafood"})


def _verify_recipe_in_db(
    store: DietitianStore, recipe_id: str, safety: SqlSafetyFilter
) -> tuple[bool, str | None, dict[str, Any]]:
    row = store.connection.execute(
        """
        SELECT r.title, r.recipe_cuisine, r.rotation_human_off, r.supper_suitable,
               c.meal_format, c.is_deep_fried, c.has_cooking_alcohol,
               c.has_raw_or_unpasteurized_risk, f.protein_family, f.allergen_tags,
               f.vf_share, f.effective_fibre_g, f.effective_sat_trans_g, f.effective_sodium_mg
        FROM wfs_recipes r
        LEFT JOIN recipe_culinary_enrichment c ON c.recipe_id = r.id
        LEFT JOIN recipe_cfg_features f ON f.recipe_id = r.id
        WHERE r.id = ?
        """,
        [recipe_id],
    ).fetchone()
    if not row:
        return False, "unknown_recipe", {}
    title, cuisine, rot_off, supper_ok, meal_fmt, deep_fried, alcohol, raw_risk = row[:8]
    protein_fam, allergen_tags, vf_share, fibre_g, sat_g, sodium_mg = row[8:]
    meta = {
        "title": str(title or recipe_id),
        "cuisine": str(cuisine or "Other"),
        "meal_format": str(meal_fmt or "plated_entree"),
        "protein_family": str(protein_fam or "egg_dairy_veg"),
        "vf_share": float(vf_share or 0.0),
        "effective_fibre_g": float(fibre_g or 0.0),
        "effective_sat_trans_g": float(sat_g or 0.0),
        "effective_sodium_mg": float(sodium_mg or 0.0),
    }
    supply_rows = store.connection.execute(
        "SELECT raw_name, allergen_flags FROM recipe_supply_enrichment WHERE recipe_id = ?",
        [recipe_id],
    ).fetchall()
    recipe_allergens = {str(a).lower() for a in (allergen_tags or [])}
    haystack = meta["title"].lower()
    for raw_name, flags in supply_rows:
        haystack += f" {str(raw_name or '').lower()}"
        recipe_allergens.update(str(f).lower() for f in (flags or []))

    fam = meta["protein_family"]
    checks = (
        (bool(rot_off), "rotation_human_off"),
        (not supper_ok, "not_supper_suitable"),
        (bool(deep_fried), "deep_fried"),
        (fam == "processed_meat", "processed_meat"),
        (safety.avoid_alcohol and bool(alcohol), "cooking_alcohol"),
        (safety.avoid_raw_risk and bool(raw_risk), "raw_or_unpasteurized_risk"),
        (safety.no_pork and (fam == "pork" or "pork" in recipe_allergens), "no_pork"),
        (
            safety.exclude_all_meat
            and (fam in _MEAT_FAMILIES or bool({"pork", "red_meat", "poultry"} & recipe_allergens)),
            "exclude_all_meat",
        ),
        (
            safety.exclude_all_meat_and_fish
            and (
                fam in (_MEAT_FAMILIES | _FISH_FAMILIES)
                or bool({"fish", "shellfish"} & recipe_allergens)
            ),
            "exclude_all_meat_and_fish",
        ),
    )
    for failed, reason in checks:
        if failed:
            return False, reason, meta
    if recipe_allergens & {a.lower() for a in safety.excluded_allergen_tags}:
        return False, "excluded_allergen_tag", meta
    if any(n and n.lower() in haystack for n in safety.custom_exclude_substrings):
        return False, "custom_exclude_substring", meta
    return True, None, meta


def _to_round_item(
    rid: str, rat: str, meta: dict[str, Any], card: CandidateFeatureCard | None,
    slot_kind: str, priority: int | None,
) -> RoundItemDetail:
    return RoundItemDetail(
        recipe_id=rid, title=meta["title"], slot_kind=slot_kind, priority=priority,
        pre_nudge_mmr_rank=card.pre_nudge_mmr_rank if card else None,
        nudge_elevated=card.nudge_elevated if card else False,
        rationale=rat, protein_family=meta["protein_family"], cuisine=meta["cuisine"],
        meal_format=meta["meal_format"], vf_share=meta["vf_share"],
        effective_fibre_g=meta["effective_fibre_g"],
        effective_sat_trans_g=meta["effective_sat_trans_g"],
        effective_sodium_mg=meta["effective_sodium_mg"],
    )


def _items_to_cards(boosts: list[RoundItemDetail]) -> list[CandidateFeatureCard]:
    return [
        CandidateFeatureCard(
            recipe_id=b.recipe_id, title=b.title, cuisine=b.cuisine,
            meal_format=b.meal_format, protein_family=b.protein_family,
            vf_share=b.vf_share, effective_fibre_g=b.effective_fibre_g,
            effective_sat_trans_g=b.effective_sat_trans_g,
            effective_sodium_mg=b.effective_sodium_mg,
        )
        for b in boosts
    ]


def validate_and_publish_round(
    store: DietitianStore,
    config: DietitianConfig,
    candidates: list[CandidateFeatureCard],
    curation_output: CurationOutput,
    compiled: CompiledConstraints,
    snapshot: FrozenEvalSnapshot,
    *,
    trigger_kind: str,
    t4_action: str,
    llm_mode: str,
    model_id: str,
    apply_override: bool | None = None,
    mcp_client: Any = None,
    now: datetime | None = None,
    balance_report: CombinatorialBalanceReport | None = None,
    nudge_items: list[NudgeItem] | None = None,
) -> RoundDetail:
    """Double-gate picks against DuckDB, persist round state, and optionally publish."""
    stamp = now or datetime.now(UTC)
    round_id = f"round_{stamp.strftime('%Y%m%d%H%M%S')}_{uuid.uuid4().hex[:6]}"
    card_by_id = {c.recipe_id: c for c in candidates}
    rejected: list[dict[str, str]] = []
    chosen: list[tuple[str, str, dict[str, Any]]] = []
    seen: set[str] = set()

    for pick in curation_output.picks:
        if len(chosen) >= 10:
            break
        if pick.recipe_id in seen:
            rejected.append({"recipe_id": pick.recipe_id, "reason": "duplicate"})
            continue
        ok, reason, meta = _verify_recipe_in_db(store, pick.recipe_id, compiled.sql_safety_filter)
        if not ok:
            rejected.append({"recipe_id": pick.recipe_id, "reason": reason or "rejected"})
            continue
        seen.add(pick.recipe_id)
        chosen.append((pick.recipe_id, pick.rationale, meta))

    backfilled = 0
    for card in sorted(
        candidates, key=lambda c: (c.pre_nudge_mmr_rank is None, c.pre_nudge_mmr_rank or 9999)
    ):
        if len(chosen) >= 14:
            break
        if card.recipe_id in seen:
            continue
        ok, reason, meta = _verify_recipe_in_db(store, card.recipe_id, compiled.sql_safety_filter)
        if not ok:
            rejected.append({"recipe_id": card.recipe_id, "reason": reason or "rejected"})
            continue
        seen.add(card.recipe_id)
        if len(chosen) < 10:
            backfilled += 1
        chosen.append((card.recipe_id, "Verified MMR backfill pick.", meta))

    boosts = [
        _to_round_item(r, rat, m, card_by_id.get(r), "boost", i)
        for i, (r, rat, m) in enumerate(chosen[:10], 1)
    ]
    reserves = [
        _to_round_item(r, rat, m, card_by_id.get(r), "reserve", i)
        for i, (r, rat, m) in enumerate(chosen[10:14], 11)
    ]
    report = balance_report or evaluate_combinatorial_210(_items_to_cards(boosts))
    effective_apply = (
        store.get_runtime_settings(config).apply_live if apply_override is None else apply_override
    )
    is_dry_run = trigger_kind == "preview_dry_run"
    applied = bool(effective_apply and not is_dry_run)
    audit: dict[str, Any] = {
        "rejected": rejected, "backfilled_count": backfilled,
        "hide_count": 0, "show_count": 0, "pruned_stale_ids": [],
    }
    applied_nudges: list[str] = []
    if not is_dry_run:
        applied_nudges = persist_round(
            store, round_id=round_id, stamp=stamp, trigger_kind=trigger_kind,
            t4_action=t4_action, llm_mode=llm_mode, model_id=model_id, applied=applied,
            snapshot=snapshot, curation_output=curation_output, audit=audit, report=report,
            boosts=boosts, reserves=reserves, nudge_items=nudge_items,
        )
        if applied:
            audit["pruned_stale_ids"] = publish_live_mcp(store, config, mcp_client, boosts, stamp)
            update_round_audit(store, round_id, audit)

    return RoundDetail(
        round_id=round_id, created_at=stamp.isoformat(), trigger_kind=trigger_kind,
        t4_action=t4_action, llm_mode=llm_mode, model_id=model_id, applied_to_mcp=applied,
        target_week_start=snapshot.target_week_start, boosts=boosts, reserves=reserves,
        window_context=snapshot.window_context, gap_digest=curation_output.gap_digest,
        guardrail_audit=audit, balance_report=report, applied_nudge_ids=applied_nudges,
    )

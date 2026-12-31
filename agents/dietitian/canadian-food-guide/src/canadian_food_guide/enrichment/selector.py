from __future__ import annotations

import itertools
import statistics
from collections import Counter
from typing import Any

from canadian_food_guide.curation.schemas import (
    AnonymousHouseholdRubric,
    CandidateFeatureCard,
    CombinatorialBalanceReport,
    NudgeItem,
    SqlSafetyFilter,
    UpcomingWindowContext,
)
from canadian_food_guide.db.store import DietitianStore
from canadian_food_guide.enrichment.nudges import score_nudge_affinity

_PESC_FAMILIES = frozenset({"fish_seafood", "plant_legume_soy", "egg_dairy_veg"})
_MAX_NUDGE_SLOTS = 3


def _build_safety_sql(safety: SqlSafetyFilter, window: UpcomingWindowContext) -> tuple[str, list]:
    clauses = [
        "r.supper_suitable", "NOT r.rotation_human_off",
        "(r.is_discoverable OR r.cooked_suppressed)",
        "f.protein_family != 'processed_meat'", "NOT c.is_deep_fried",
    ]
    params: list[Any] = []
    for tag in safety.excluded_allergen_tags:
        clauses.append("NOT list_contains(f.allergen_tags, ?)")
        params.append(tag)
    for sub in safety.custom_exclude_substrings:
        pat = f"%{sub.lower().strip()}%"
        clauses.extend([
            "LOWER(r.title) NOT LIKE ?",
            "NOT EXISTS (SELECT 1 FROM wfs_recipe_supplies rs "
            "WHERE rs.recipe_id = r.id AND LOWER(rs.raw_name) LIKE ?)",
        ])
        params.extend([pat, pat])
    if safety.avoid_alcohol:
        clauses.append("NOT c.has_cooking_alcohol")
    if safety.avoid_raw_risk:
        clauses.append("NOT c.has_raw_or_unpasteurized_risk")
    if safety.no_pork:
        clauses.append("NOT list_contains(f.allergen_tags, 'pork')")
    if safety.exclude_all_meat:
        clauses.append(
            "f.protein_family NOT IN ('lean_poultry', 'lean_red_meat_pork', "
            "'blended_plant_animal', 'processed_meat')"
        )
        for tag in ("pork", "red_meat", "poultry"):
            clauses.append("NOT list_contains(f.allergen_tags, ?)")
            params.append(tag)
    if safety.exclude_all_meat_and_fish:
        clauses.append("f.protein_family != 'fish_seafood'")
        for tag in ("fish", "shellfish"):
            clauses.append("NOT list_contains(f.allergen_tags, ?)")
            params.append(tag)
    if window.policy_prep_cap_100pct_weeknight and safety.weeknight_max_prep_minutes is not None:
        clauses.append("(r.total_minutes IS NULL OR r.total_minutes <= ?)")
        params.append(int(safety.weeknight_max_prep_minutes))
    excluded_ids = sorted(
        set(window.protected_upcoming_recipe_ids) | set(window.recent_cooked_cooldown_ids)
    )
    if excluded_ids:
        clauses.append("NOT list_contains(?::VARCHAR[], r.id)")
        params.append(excluded_ids)
    return " AND ".join(clauses), params


def _row_to_card(row: tuple) -> CandidateFeatureCard:
    badges = [n for ok, n in (
        (row[19], "iron_vitc_synergy"), (row[20], "bone_ca_vitd"),
        (row[21], "heart_healthy_ldl"), (row[22], "b12_source"),
    ) if ok]
    return CandidateFeatureCard(
        recipe_id=str(row[0]), title=str(row[1]), language=str(row[2] or "en"),
        cuisine=str(row[3] or "Other"), meal_format=str(row[4]), protein_family=str(row[5]),
        total_minutes=int(row[6]) if row[6] is not None else None, rating=int(row[7] or 0),
        vf_share=float(row[8]), sg_share=float(row[9]), pf_share=float(row[10]),
        effective_protein_g=float(row[11]), effective_fibre_g=float(row[12]),
        effective_sat_trans_g=float(row[13]), effective_sodium_mg=float(row[14]),
        intrinsic_balance_score=float(row[15]), self_balance_tier=str(row[16]),
        missing_plate_pillar=row[17], has_dark_green_veg=bool(row[18]),
        has_orange_veg=bool(row[23]), has_intact_whole_grain=bool(row[24]), badges=badges,
        appliances_used=list(row[25] or []), is_deconstructable_family=bool(row[26]),
        is_batch_friendly=bool(row[27]), is_sheet_pan_or_one_pot=bool(row[28]),
        spice_level=str(row[29] or "mild"), has_separable_dairy=bool(row[30]),
        has_separable_spice=bool(row[31]), allergen_tags=list(row[32] or []),
    )


def _mmr_order(
    pool: list[CandidateFeatureCard], rubric: AnonymousHouseholdRubric, limit: int
) -> list[CandidateFeatureCard]:
    ordered, remaining = [], list(pool)
    cuis_c, fmt_c, prot_c = Counter(), Counter(), Counter()
    while remaining and len(ordered) < limit:
        best_idx, best_val = 0, -1e9
        for i, cand in enumerate(remaining):
            penalty = (cuis_c[cand.cuisine] * 9.0 + fmt_c[cand.meal_format] * 7.0
                       + prot_c[cand.protein_family] * 8.5)
            bonus = 2.0 if (cand.total_minutes is not None and cand.total_minutes <= 35) else 0.0
            if cand.cuisine in rubric.preferred_cuisines:
                bonus += 2.5
            val = cand.intrinsic_balance_score + bonus - penalty
            if val > best_val:
                best_val, best_idx = val, i
        picked = remaining.pop(best_idx)
        ordered.append(picked.model_copy(update={"pre_nudge_mmr_rank": len(ordered) + 1}))
        cuis_c[picked.cuisine] += 1
        fmt_c[picked.meal_format] += 1
        prot_c[picked.protein_family] += 1
    return ordered


def select_mmr_candidates(
    store: DietitianStore,
    safety_filter: SqlSafetyFilter,
    rubric: AnonymousHouseholdRubric,
    window: UpcomingWindowContext,
    nudges: list[NudgeItem],
    *,
    limit: int = 24,
) -> list[CandidateFeatureCard]:
    where_sql, params = _build_safety_sql(safety_filter, window)
    rows = store.connection.execute(
        "SELECT r.id, r.title, r.in_language, r.recipe_cuisine, c.meal_format, f.protein_family, "
        "r.total_minutes, r.rating, f.vf_share, f.sg_share, f.pf_share, f.effective_protein_g, "
        "f.effective_fibre_g, f.effective_sat_trans_g, f.effective_sodium_mg, "
        "f.intrinsic_balance_score, f.self_balance_tier, f.missing_plate_pillar, "
        "f.has_dark_green_veg, f.badge_iron_vitc_synergy, f.badge_bone_ca_vitd, "
        "f.badge_heart_healthy_ldl, f.badge_b12_source, f.has_orange_veg, "
        "f.has_intact_whole_grain, c.appliances_used, c.is_deconstructable_family, "
        "c.is_batch_friendly, c.is_sheet_pan_or_one_pot, c.spice_level, "
        "c.has_separable_dairy, c.has_separable_spice, f.allergen_tags "
        "FROM wfs_recipes r "
        "JOIN recipe_cfg_features f ON f.recipe_id = r.id "
        "JOIN recipe_culinary_enrichment c ON c.recipe_id = r.id "
        f"WHERE {where_sql} ORDER BY f.intrinsic_balance_score DESC",
        params,
    ).fetchall()
    pool = [_row_to_card(r) for r in rows]
    ordered = _mmr_order(pool, rubric, max(limit, 14))
    if nudges and len(ordered) >= limit:
        seen = {c.recipe_id for c in ordered}
        extras = sorted(
            [c for c in pool if c.recipe_id not in seen and score_nudge_affinity(c, nudges) > 0],
            key=lambda c: -score_nudge_affinity(c, nudges),
        )[:3]
        for idx, ex in enumerate(extras):
            ordered.append(ex.model_copy(update={"pre_nudge_mmr_rank": len(ordered) + idx + 1}))
    return ordered[:limit]


def rank_deterministic_14(
    candidates: list[CandidateFeatureCard],
    rubric: AnonymousHouseholdRubric,
    nudges: list[NudgeItem],
) -> list[CandidateFeatureCard]:
    base = list(candidates)
    top10_base = base[:10]
    base_top10_ids = {c.recipe_id for c in top10_base}
    nudge_cap = min(_MAX_NUDGE_SLOTS, max((n.max_slots for n in nudges), default=0))
    chosen: list[CandidateFeatureCard] = []
    if nudges and nudge_cap > 0:
        elevated = sorted(
            [c for c in base if c.recipe_id not in base_top10_ids
             and score_nudge_affinity(c, nudges) > 0],
            key=lambda c: (-score_nudge_affinity(c, nudges), -c.intrinsic_balance_score),
        )[:nudge_cap]
        chosen = [c.model_copy(update={"nudge_elevated": True}) for c in elevated]
    chosen_ids = {c.recipe_id for c in chosen}
    fill = [c for c in base if c.recipe_id not in chosen_ids]
    top10 = (fill[: 10 - len(chosen)] + chosen)[:10]

    min_pesc = int(round(rubric.min_pescatarian_share * 10))
    if min_pesc > 0 and len(top10) == 10:
        while sum(1 for c in top10 if c.protein_family in _PESC_FAMILIES) < min_pesc:
            top_ids = {c.recipe_id for c in top10}
            swaps = [c for c in base if c.recipe_id not in top_ids
                     and c.protein_family in _PESC_FAMILIES]
            non_pesc_idx = next(
                (i for i in range(len(top10) - 1, -1, -1)
                 if top10[i].protein_family not in _PESC_FAMILIES),
                None,
            )
            if not swaps or non_pesc_idx is None:
                break
            top10[non_pesc_idx] = swaps[0]

    used = {c.recipe_id for c in top10}
    return top10 + [c for c in base if c.recipe_id not in used][:4]


def evaluate_combinatorial_210(top10: list[CandidateFeatureCard]) -> CombinatorialBalanceReport:
    deck = top10[:10]
    k = min(4, len(deck))
    combos = list(itertools.combinations(deck, k)) if k > 0 else []
    if not combos:
        return CombinatorialBalanceReport(
            total_subsets=0, passing_subsets=0, pass_rate=0.0, median_vf_share=0.0,
            median_fibre_g=0.0, worst_p95_sat_trans_g=0.0, worst_p95_sodium_mg=0.0,
            distinct_cuisines=0, distinct_formats=0, distinct_protein_families=0,
            fish_plant_veg_count=0,
        )
    wk_vf = [sum(m.vf_share for m in c) / k for c in combos]
    wk_fib = [sum(m.effective_fibre_g for m in c) / k for c in combos]
    wk_sat = [sum(m.effective_sat_trans_g for m in c) / k for c in combos]
    wk_na = [sum(m.effective_sodium_mg for m in c) / k for c in combos]
    passing = sum(
        1 for avf, afib, asat, ana in zip(wk_vf, wk_fib, wk_sat, wk_na)
        if avf >= 0.42 and afib >= 6.0 and asat <= 7.0 and ana <= 850.0
    )
    p95_idx = min(len(wk_sat) - 1, int(0.95 * len(wk_sat)))
    return CombinatorialBalanceReport(
        total_subsets=len(combos), passing_subsets=passing,
        pass_rate=round(passing / len(combos), 4),
        median_vf_share=round(statistics.median(wk_vf), 3),
        median_fibre_g=round(statistics.median(wk_fib), 2),
        worst_p95_sat_trans_g=round(sorted(wk_sat)[p95_idx], 2),
        worst_p95_sodium_mg=round(sorted(wk_na)[p95_idx], 0),
        distinct_cuisines=len({m.cuisine for m in deck}),
        distinct_formats=len({m.meal_format for m in deck}),
        distinct_protein_families=len({m.protein_family for m in deck}),
        fish_plant_veg_count=sum(1 for m in deck if m.protein_family in _PESC_FAMILIES),
    )

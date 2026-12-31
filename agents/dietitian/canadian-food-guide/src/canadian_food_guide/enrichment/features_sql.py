from __future__ import annotations

import json
import time
from datetime import UTC, datetime

from canadian_food_guide.curation.schemas import (
    EnrichmentSummary,
    RecipeEnrichmentResponse,
    SupplyEnrichmentItem,
)
from canadian_food_guide.db.store import DietitianStore
from canadian_food_guide.enrichment.cnf_matcher import CnfMatcher, norm_text
from canadian_food_guide.enrichment.culinary import (
    classify_plate_pillar,
    extract_culinary_profile,
    extract_supply_allergens,
)

_ROLLUP_SQL = """
INSERT INTO recipe_cfg_features
WITH sn AS (
    SELECT s.recipe_id, s.ordinal, s.raw_name, s.matched_food_code, s.match_method,
        s.match_confidence, s.estimated_grams, s.plate_pillar, s.allergen_flags,
        MAX(CASE WHEN na.Nutrient_Code=208 THEN na.Nutrient_Amount*s.estimated_grams/100 END) kcal,
        MAX(CASE WHEN na.Nutrient_Code=203 THEN na.Nutrient_Amount*s.estimated_grams/100 END) prot,
        MAX(CASE WHEN na.Nutrient_Code=291 THEN na.Nutrient_Amount*s.estimated_grams/100 END) fib,
        MAX(CASE WHEN na.Nutrient_Code=606 THEN na.Nutrient_Amount*s.estimated_grams/100 END) sat,
        MAX(CASE WHEN na.Nutrient_Code=605 THEN na.Nutrient_Amount*s.estimated_grams/100 END) trn,
        MAX(CASE WHEN na.Nutrient_Code=645 THEN na.Nutrient_Amount*s.estimated_grams/100 END) mufa,
        MAX(CASE WHEN na.Nutrient_Code=646 THEN na.Nutrient_Amount*s.estimated_grams/100 END) pufa,
        MAX(CASE WHEN na.Nutrient_Code=307 THEN na.Nutrient_Amount*s.estimated_grams/100 END) na,
        MAX(CASE WHEN na.Nutrient_Code=303 THEN na.Nutrient_Amount*s.estimated_grams/100 END) fe,
        MAX(CASE WHEN na.Nutrient_Code=301 THEN na.Nutrient_Amount*s.estimated_grams/100 END) ca,
        MAX(CASE WHEN na.Nutrient_Code=306 THEN na.Nutrient_Amount*s.estimated_grams/100 END) k,
        MAX(CASE WHEN na.Nutrient_Code=328 THEN na.Nutrient_Amount*s.estimated_grams/100 END) vd,
        MAX(CASE WHEN na.Nutrient_Code=418 THEN na.Nutrient_Amount*s.estimated_grams/100 END) b12,
        MAX(CASE WHEN na.Nutrient_Code=401 THEN na.Nutrient_Amount*s.estimated_grams/100 END) vc,
        MAX(CASE WHEN na.Nutrient_Code=435 THEN na.Nutrient_Amount*s.estimated_grams/100 END) fol
    FROM recipe_supply_enrichment s
    LEFT JOIN cnf.nutrient_amount na ON na.Food_Code = s.matched_food_code
      AND na.Nutrient_Code IN (208,203,291,606,605,645,646,307,269,303,301,306,328,418,401,435)
    WHERE s.recipe_id = ANY(?) GROUP BY ALL
),
agg AS (
    SELECT r.id AS recipe_id, r.content_hash, r.card_protein_g, r.card_fibre_g,
        r.card_sat_fat_g, r.card_sodium_mg, c.is_deep_fried,
        COUNT(*) FILTER (WHERE sn.match_method!='pantry_skip' AND sn.estimated_grams IS NOT NULL) q_s,
        COUNT(*) FILTER (WHERE sn.matched_food_code IS NOT NULL AND sn.estimated_grams IS NOT NULL) m_s,
        COALESCE(AVG(sn.match_confidence) FILTER (WHERE sn.match_method!='pantry_skip'),0.0) conf,
        COALESCE(SUM(sn.estimated_grams) FILTER (WHERE sn.plate_pillar LIKE 'produce_%'
            AND lower(sn.raw_name) NOT SIMILAR TO '%(pomme de terre|potato)%'),0.0)/r.servings vf_g,
        COALESCE(SUM(sn.estimated_grams) FILTER (WHERE sn.plate_pillar LIKE 'grain_%'
            OR lower(sn.raw_name) SIMILAR TO '%(pomme de terre|potato)%'),0.0)/r.servings sg_g,
        COALESCE(SUM(sn.estimated_grams) FILTER (WHERE sn.plate_pillar LIKE 'protein_%'),0.0)/r.servings pf_g,
        COALESCE(SUM(sn.estimated_grams) FILTER (WHERE sn.plate_pillar='produce_dark_green'),0.0)/r.servings dg_g,
        COALESCE(SUM(sn.estimated_grams) FILTER (WHERE sn.plate_pillar='produce_orange'),0.0)/r.servings ov_g,
        COALESCE(SUM(sn.estimated_grams) FILTER (WHERE sn.plate_pillar='grain_intact_whole'),0.0)/r.servings wg_g,
        COALESCE(SUM(sn.estimated_grams) FILTER (WHERE sn.plate_pillar IN ('protein_legume_soy','protein_nut_seed')),0.0)/r.servings pl_g,
        COALESCE(SUM(sn.estimated_grams) FILTER (WHERE sn.plate_pillar='protein_fish_seafood'),0.0)/r.servings fi_g,
        COALESCE(SUM(sn.estimated_grams) FILTER (WHERE sn.plate_pillar='protein_poultry'),0.0)/r.servings po_g,
        COALESCE(SUM(sn.estimated_grams) FILTER (WHERE sn.plate_pillar='protein_red_meat'),0.0)/r.servings rm_g,
        COALESCE(SUM(sn.estimated_grams) FILTER (WHERE sn.plate_pillar='protein_processed_meat'),0.0)/r.servings pm_g,
        COALESCE(SUM(sn.prot),0.0)/r.servings cnf_prot,
        COALESCE(SUM(sn.fib),0.0)/r.servings cnf_fib,
        (COALESCE(SUM(sn.sat),0.0)+COALESCE(SUM(sn.trn),0.0))/r.servings cnf_sat,
        (COALESCE(SUM(sn.mufa),0.0)+COALESCE(SUM(sn.pufa),0.0))/r.servings cnf_unsat,
        COALESCE(SUM(sn.na),0.0)/r.servings cnf_na,
        COALESCE(SUM(sn.fe),0.0)/r.servings fe, COALESCE(SUM(sn.ca),0.0)/r.servings ca,
        COALESCE(SUM(sn.k),0.0)/r.servings k, COALESCE(SUM(sn.vd),0.0)/r.servings vd,
        COALESCE(SUM(sn.b12),0.0)/r.servings b12, COALESCE(SUM(sn.vc),0.0)/r.servings vc,
        COALESCE(SUM(sn.fol),0.0)/r.servings fol,
        COALESCE(FLATTEN(LIST(sn.allergen_flags) FILTER (WHERE len(sn.allergen_flags)>0)),[]) raw_al
    FROM wfs_recipes r JOIN recipe_culinary_enrichment c ON c.recipe_id = r.id
    LEFT JOIN sn ON sn.recipe_id = r.id WHERE r.id = ANY(?)
    GROUP BY r.id, r.content_hash, r.servings, r.card_protein_g, r.card_fibre_g,
        r.card_sat_fat_g, r.card_sodium_mg, c.is_deep_fried
),
calc AS (
    SELECT *,
        CASE WHEN (vf_g+sg_g+pf_g)>0 THEN vf_g/(vf_g+sg_g+pf_g) ELSE 0.0 END vf_s,
        CASE WHEN (vf_g+sg_g+pf_g)>0 THEN sg_g/(vf_g+sg_g+pf_g) ELSE 0.0 END sg_s,
        CASE WHEN (vf_g+sg_g+pf_g)>0 THEN pf_g/(vf_g+sg_g+pf_g) ELSE 0.0 END pf_s,
        CASE WHEN pm_g>=25 THEN 'processed_meat'
             WHEN pl_g>=30 AND (fi_g+po_g+rm_g)>=40 THEN 'blended_plant_animal'
             WHEN fi_g>=40 THEN 'fish_seafood' WHEN pl_g>=45 THEN 'plant_legume_soy'
             WHEN po_g>=45 THEN 'lean_poultry' WHEN rm_g>=40 THEN 'lean_red_meat_pork'
             ELSE 'egg_dairy_veg' END pfam,
        COALESCE(card_protein_g, cnf_prot) ep,
        GREATEST(cnf_fib, COALESCE(card_fibre_g, 0.0)) ef,
        GREATEST(cnf_sat, COALESCE(card_sat_fat_g, 0.0)) es,
        GREATEST(cnf_na, COALESCE(card_sodium_mg, 0.0)) ena
    FROM agg
),
sc AS (
    SELECT *, (vf_g>=140 AND sg_g>=35 AND ep BETWEEN 18 AND 60) tp,
        ROUND(GREATEST(0.0,35.0*(1.0-(ABS(vf_s-0.5)+ABS(sg_s-0.25)+ABS(pf_s-0.25))/0.8))
        + CASE WHEN vf_g>=140 AND sg_g>=35 AND ep BETWEEN 18 AND 60 THEN 10 ELSE 0 END
        + CASE WHEN dg_g>=25 THEN 3 ELSE 0 END + CASE WHEN ov_g>=35 THEN 3 ELSE 0 END
        + CASE WHEN wg_g>=20 THEN 5 ELSE 0 END
        + CASE WHEN ef>=7 THEN 14 WHEN ef>=4.2 THEN 10 WHEN ef>=2.5 THEN 4 ELSE 0 END
        + CASE WHEN es<6 THEN 13 WHEN es<=8.5 THEN 7 WHEN es>=13 THEN -12 ELSE 0 END
        + CASE WHEN ena<690 THEN 12 WHEN ena<=950 THEN 7 WHEN ena>=1400 THEN -15 ELSE 0 END
        + CASE WHEN cnf_sat>0 AND (cnf_unsat/cnf_sat)>=1.5 THEN 6 ELSE 0 END
        + CASE WHEN pfam='processed_meat' OR is_deep_fried THEN -25 ELSE 0 END, 1) bal
    FROM calc
)
SELECT recipe_id, content_hash, q_s, m_s,
    CASE WHEN q_s>0 THEN ROUND(m_s::DOUBLE/q_s,3) ELSE 0.0 END,
    ROUND(conf,3), ROUND(vf_g,1), ROUND(sg_g,1), ROUND(pf_g,1),
    ROUND(vf_s,3), ROUND(sg_s,3), ROUND(pf_s,3), dg_g>=25, ov_g>=35, wg_g>=20, pfam,
    ROUND(ep,1), ROUND(ef,1), ROUND(es,1), ROUND(ena,0),
    ROUND(cnf_unsat/NULLIF(cnf_sat,0),2), ROUND(fe,2), ROUND(ca,0), ROUND(k,0),
    ROUND(vd,2), ROUND(b12,2), ROUND(vc,1), ROUND(fol,0),
    (fe>=2.7 AND vc>=15), (ca>=195 OR vd>=3),
    (cnf_fib>=4.2 AND cnf_unsat>cnf_sat*1.5 AND es<6),
    (b12>=0.36), (ena<690), (es<6), bal,
    CASE WHEN tp AND vf_s>=0.42 AND ef>=5 AND es<=6 AND ena<=690
              AND pfam!='processed_meat' AND NOT is_deep_fried THEN 'tier1_strict'
         WHEN tp AND vf_s>=0.38 AND ef>=4.2 AND es<=9 AND ena<=1150
              AND pfam!='processed_meat' AND NOT is_deep_fried THEN 'tier2_practical'
         WHEN pfam!='processed_meat' AND NOT is_deep_fried AND ep>=18
              AND (vf_s>=0.20 OR sg_s>=0.15) THEN 'tier3_two_pillar'
         ELSE 'unbalanced' END,
    CASE WHEN vf_s<0.30 AND ep>=18 THEN 'add_veg_side'
         WHEN sg_s<0.15 AND ep>=18 THEN 'add_grain_side'
         WHEN ep<15 THEN 'add_protein' ELSE NULL END,
    list_distinct(raw_al), ?
FROM sc
"""  # noqa: E501


def enrich_recipes(store: DietitianStore, *, force: bool = False) -> EnrichmentSummary:
    t0, conn = time.perf_counter(), store.connection
    tables = ("recipe_supply_enrichment", "recipe_culinary_enrichment", "recipe_cfg_features")
    for tbl in tables:
        conn.execute(f"DELETE FROM {tbl} WHERE recipe_id NOT IN (SELECT id FROM wfs_recipes)")
    rows = conn.execute(
        "SELECT r.id, r.title, r.content_hash, r.schema_org_json, f.content_hash "
        "FROM wfs_recipes r LEFT JOIN recipe_cfg_features f ON f.recipe_id = r.id"
    ).fetchall()
    stale = [r for r in rows if force or r[2] != r[4]]
    stale_ids, sup_n, matched, unmatched = [r[0] for r in stale], 0, 0, 0
    if stale_ids:
        matcher = CnfMatcher(store)
        for tbl in tables:
            conn.execute(f"DELETE FROM {tbl} WHERE recipe_id = ANY(?)", [stale_ids])
        sup_rows, cul_rows = [], []
        for rid, title, _, schema_raw, _ in stale:
            so = json.loads(schema_raw) if isinstance(schema_raw, str) else (schema_raw or {})
            cul = extract_culinary_profile(title, so)
            cul_rows.append((
                rid, cul["meal_format"], cul["cooking_methods"], cul["appliances_used"],
                cul["spice_level"], cul["has_separable_spice"], cul["has_separable_dairy"],
                cul["is_deep_fried"], cul["is_sheet_pan_or_one_pot"],
                cul["is_deconstructable_family"], cul["is_batch_friendly"],
                cul["has_cooking_alcohol"], cul["has_raw_or_unpasteurized_risk"],
            ))
            for idx, s in enumerate(so.get("supply") or []):
                raw, rq = s.get("name") or "", s.get("requiredQuantity") or {}
                qv = float(rq["value"]) if rq.get("value") is not None else None
                cnf, method, conf = matcher.match(raw)
                grams, g_src = matcher.estimate_grams(raw, qv, rq.get("unitText"), cnf)
                if method != "pantry_skip" and grams is not None:
                    matched += int(cnf is not None)
                    unmatched += int(cnf is None)
                sup_rows.append((
                    rid, idx, raw, qv, rq.get("unitText"), cnf["code"] if cnf else None,
                    cnf["grp"] if cnf else None, method, conf, grams, g_src,
                    classify_plate_pillar(norm_text(raw), cnf), extract_supply_allergens(raw),
                ))
        sup_n = len(sup_rows)
        conn.executemany(
            "INSERT INTO recipe_culinary_enrichment VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)", cul_rows
        )
        if sup_rows:
            conn.executemany(
                "INSERT INTO recipe_supply_enrichment VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)", sup_rows
            )
        conn.execute(_ROLLUP_SQL, [stale_ids, stale_ids, datetime.now(UTC)])
    tot_q = matched + unmatched
    return EnrichmentSummary(
        recipes_total=len(rows), recipes_enriched=len(stale),
        recipes_skipped=len(rows) - len(stale), supplies_enriched=sup_n,
        matched_supplies=matched, unmatched_supplies=unmatched,
        match_rate=round(matched / tot_q, 4) if tot_q else 1.0,
        elapsed_ms=round((time.perf_counter() - t0) * 1000.0, 1),
    )


def get_recipe_enrichment(store: DietitianStore, recipe_id: str) -> RecipeEnrichmentResponse | None:
    row = store.connection.execute(
        "SELECT r.id, r.title, r.recipe_cuisine, COALESCE(c.meal_format, 'plated_entree'), "
        "f.protein_family, f.self_balance_tier, f.intrinsic_balance_score, f.vf_share, "
        "f.sg_share, f.pf_share, f.cnf_coverage, f.effective_protein_g, f.effective_fibre_g, "
        "f.effective_sat_trans_g, f.effective_sodium_mg, f.fop_sodium_pass, f.fop_sat_fat_pass, "
        "f.badge_iron_vitc_synergy, f.badge_bone_ca_vitd, f.badge_heart_healthy_ldl, "
        "f.badge_b12_source, f.allergen_tags, COALESCE(c.is_deep_fried, FALSE), "
        "COALESCE(c.has_cooking_alcohol, FALSE), COALESCE(b.times_boosted_without_selection, 0), "
        "b.cooldown_until FROM wfs_recipes r JOIN recipe_cfg_features f ON f.recipe_id = r.id "
        "LEFT JOIN recipe_culinary_enrichment c ON c.recipe_id = r.id "
        "LEFT JOIN recipe_backoff b ON b.recipe_id = r.id WHERE r.id = ?", [recipe_id],
    ).fetchone()
    if not row:
        return None
    badges = [n for ok, n in ((row[17], "iron_vitc_synergy"), (row[18], "bone_ca_vitd"),
              (row[19], "heart_healthy_ldl"), (row[20], "b12_source")) if ok]
    sup_rows = store.connection.execute(
        "SELECT ordinal, raw_name, matched_food_code, cnf_food_group_code, match_method, "
        "match_confidence, estimated_grams, grams_source, plate_pillar, allergen_flags "
        "FROM recipe_supply_enrichment WHERE recipe_id = ? ORDER BY ordinal", [recipe_id],
    ).fetchall()
    return RecipeEnrichmentResponse(
        recipe_id=row[0], title=row[1], cuisine=row[2], meal_format=row[3], protein_family=row[4],
        self_balance_tier=row[5], intrinsic_balance_score=float(row[6]),
        vf_share=float(row[7]), sg_share=float(row[8]), pf_share=float(row[9]),
        cnf_coverage=float(row[10]), effective_protein_g=float(row[11]),
        effective_fibre_g=float(row[12]), effective_sat_trans_g=float(row[13]),
        effective_sodium_mg=float(row[14]), fop_sodium_pass=bool(row[15]),
        fop_sat_fat_pass=bool(row[16]), badges=badges, allergen_tags=list(row[21] or []),
        is_deep_fried=bool(row[22]), has_cooking_alcohol=bool(row[23]),
        times_boosted_without_selection=int(row[24]),
        cooldown_until=row[25].isoformat() if row[25] else None,
        supplies=[SupplyEnrichmentItem(
            ordinal=s[0], raw_name=s[1], matched_food_code=s[2], cnf_food_group_code=s[3],
            match_method=s[4], match_confidence=float(s[5]), estimated_grams=s[6],
            grams_source=s[7], plate_pillar=s[8], allergen_flags=list(s[9] or []),
        ) for s in sup_rows],
    )

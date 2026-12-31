from __future__ import annotations

from collections import Counter
from datetime import date, timedelta

from canadian_food_guide.curation.schemas import (
    CommittedCustomProtein,
    MultiDishDayRollup,
    UpcomingWindowContext,
)
from canadian_food_guide.db.store import DietitianStore
from canadian_food_guide.enrichment.cnf_matcher import norm_text

CUSTOM_PROTEIN_HINTS: dict[str, tuple[str, ...]] = {
    "lean_red_meat_pork": (
        "filet mignon", "steak", "boeuf", "porc", "pork", "beef", "agneau",
        "lamb", "tourtiere", "bavette",
    ),
    "lean_poultry": ("poulet", "chicken", "dinde", "turkey", "vol-au-vent", "canard"),
    "fish_seafood": ("saumon", "salmon", "poisson", "fish", "morue", "crevette", "homard", "sushi"),
    "plant_legume_soy": ("tofu", "vegetarien", "lentille", "pois chiche", "falafel"),
}


def build_upcoming_window_context(
    store: DietitianStore,
    *,
    target_week_offset: int = 0,
) -> UpcomingWindowContext:
    conn = store.connection
    week_row = conn.execute(
        "SELECT week_start_date FROM wfs_meal_plan_weeks WHERE week_offset = ?",
        [target_week_offset],
    ).fetchone()
    if week_row:
        target_ws: date = week_row[0]
    else:
        today = date.today()
        target_ws = today - timedelta(days=today.weekday()) + timedelta(weeks=target_week_offset)

    day_rows = conn.execute(
        "SELECT plan_date, non_cooking_kind, non_cooking_label, is_hosting "
        "FROM wfs_meal_plan_days WHERE week_start_date = ? ORDER BY plan_date",
        [target_ws],
    ).fetchall()

    dish_rows = conn.execute(
        "SELECT plan_date, recipe_id, role FROM wfs_meal_plan_dishes "
        "WHERE plan_date IN (SELECT plan_date FROM wfs_meal_plan_days WHERE week_start_date = ?) "
        "ORDER BY plan_date, position",
        [target_ws],
    ).fetchall()
    dishes_by_date: dict[date, list[tuple[str, str]]] = {}
    for pd, rid, role in dish_rows:
        dishes_by_date.setdefault(pd, []).append((rid, role))

    open_wkn = 0
    open_wknd = 0
    nc_counts: dict[str, int] = {}
    committed: list[CommittedCustomProtein] = []
    open_before_mystery = 0
    max_consec_nc = 0
    cur_nc_run = 0

    for idx, (pd, nc_kind, nc_label, is_hosting) in enumerate(day_rows):
        is_wknd = pd.weekday() >= 5
        has_dishes = bool(dishes_by_date.get(pd))
        if nc_kind or is_hosting:
            cur_nc_run += 1
            max_consec_nc = max(max_consec_nc, cur_nc_run)
            key = str(nc_kind or "hosting")
            nc_counts[key] = nc_counts.get(key, 0) + 1
            if nc_kind == "custom" and nc_label:
                lbl_n = norm_text(nc_label)
                for pfam, kws in CUSTOM_PROTEIN_HINTS.items():
                    if any(kw in lbl_n for kw in kws):
                        committed.append(CommittedCustomProtein(
                            plan_date=pd.isoformat(),
                            protein_family=pfam,
                            source="from_custom_label",
                        ))
        else:
            cur_nc_run = 0
            if not has_dishes:
                if is_wknd:
                    open_wknd += 1
                else:
                    open_wkn += 1
                if idx + 1 < len(day_rows) and day_rows[idx + 1][1] == "mystery":
                    open_before_mystery += 1

    voting_row = conn.execute(
        "SELECT COUNT(*) FROM wfs_meal_plan_weeks WHERE LOWER(status) LIKE '%voting%'"
    ).fetchone()
    has_voting_open = bool(voting_row and voting_row[0] > 0)

    protected_rows = conn.execute(
        "SELECT DISTINCT di.recipe_id FROM wfs_meal_plan_dishes di "
        "JOIN wfs_meal_plan_days da ON da.plan_date = di.plan_date "
        "JOIN wfs_meal_plan_weeks w ON w.week_start_date = da.week_start_date "
        "WHERE w.week_offset BETWEEN 0 AND 2"
    ).fetchall()
    protected_ids = sorted(str(r[0]) for r in protected_rows)

    cooldown_rows = conn.execute(
        "SELECT DISTINCT di.recipe_id FROM wfs_meal_plan_dishes di "
        "JOIN wfs_meal_plan_days da ON da.plan_date = di.plan_date "
        "JOIN wfs_meal_plan_weeks w ON w.week_start_date = da.week_start_date "
        "WHERE (LOWER(di.role) = 'main' AND w.week_offset BETWEEN -4 AND -1) "
        "OR (LOWER(di.role) IN ('side', 'appetizer') AND w.week_offset BETWEEN -2 AND -1)"
    ).fetchall()
    cooldown_ids = sorted(str(r[0]) for r in cooldown_rows)

    prot_rows = conn.execute(
        "SELECT f.protein_family FROM wfs_meal_plan_dishes di "
        "JOIN wfs_meal_plan_days da ON da.plan_date = di.plan_date "
        "JOIN wfs_meal_plan_weeks w ON w.week_start_date = da.week_start_date "
        "JOIN recipe_cfg_features f ON f.recipe_id = di.recipe_id "
        "WHERE w.week_offset BETWEEN -4 AND -1 AND LOWER(di.role) = 'main'"
    ).fetchall()
    recent_4wk_counts = dict(Counter(str(r[0]) for r in prot_rows))

    rollup_rows = conn.execute(
        "SELECT di.plan_date, "
        "COUNT(*) AS dish_count, "
        "LIST(LOWER(di.role) ORDER BY di.position) AS roles, "
        "COALESCE(SUM(f.veg_fruit_g), 0.0) AS vf_g, "
        "COALESCE(SUM(f.starch_grain_g), 0.0) AS sg_g, "
        "COALESCE(SUM(f.protein_food_g), 0.0) AS pf_g, "
        "COALESCE(SUM(f.effective_protein_g), 0.0) AS total_prot, "
        "COALESCE(SUM(f.effective_fibre_g), 0.0) AS total_fib "
        "FROM wfs_meal_plan_dishes di "
        "JOIN wfs_meal_plan_days da ON da.plan_date = di.plan_date "
        "JOIN recipe_cfg_features f ON f.recipe_id = di.recipe_id "
        "WHERE da.week_start_date = ? "
        "AND LOWER(di.role) IN ('main', 'side', 'appetizer') "
        "GROUP BY di.plan_date HAVING COUNT(*) >= 1 ORDER BY di.plan_date",
        [target_ws],
    ).fetchall()
    rollups: list[MultiDishDayRollup] = []
    for pd, cnt, roles, vf_g, sg_g, pf_g, tot_prot, tot_fib in rollup_rows:
        tot_g = float(vf_g) + float(sg_g) + float(pf_g)
        vf_s = round(float(vf_g) / tot_g, 3) if tot_g > 0 else 0.0
        sg_s = round(float(sg_g) / tot_g, 3) if tot_g > 0 else 0.0
        pf_s = round(float(pf_g) / tot_g, 3) if tot_g > 0 else 0.0
        rollups.append(MultiDishDayRollup(
            plan_date=pd.isoformat(),
            dish_count=int(cnt),
            roles=list(roles or []),
            vf_share=vf_s,
            sg_share=sg_s,
            pf_share=pf_s,
            total_protein_g=round(float(tot_prot), 1),
            total_fibre_g=round(float(tot_fib), 1),
            is_self_balanced=(vf_s >= 0.40 and float(tot_prot) >= 18.0 and float(tot_fib) >= 4.2),
        ))

    return UpcomingWindowContext(
        target_week_start=target_ws.isoformat(),
        open_weeknights=open_wkn,
        open_weekends=open_wknd,
        non_cooking_counts=nc_counts,
        committed_custom_proteins=committed,
        open_before_mystery=open_before_mystery,
        max_consecutive_non_cook=max_consec_nc,
        policy_prep_cap_100pct_weeknight=(open_wknd == 0),
        policy_weekend_guest_active=(open_wknd >= 1),
        policy_leftover_batch_bonus=(open_before_mystery >= 1 and max_consec_nc < 3),
        policy_avoid_huge_batch_waste=(max_consec_nc >= 3 or (open_wkn + open_wknd) <= 2),
        has_voting_open=has_voting_open,
        protected_upcoming_recipe_ids=protected_ids,
        recent_cooked_cooldown_ids=cooldown_ids,
        recent_4wk_protein_counts=recent_4wk_counts,
        multi_dish_rollups=rollups,
    )

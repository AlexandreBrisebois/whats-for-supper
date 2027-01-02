from __future__ import annotations

import json
from collections.abc import Callable
from datetime import UTC, datetime
from typing import Any

from canadian_food_guide.curation.schemas import AttributionSummary, SyncSummary
from canadian_food_guide.db.store import DietitianStore
from canadian_food_guide.mcp_client import (
    get_historical_interest,
    get_meal_plans,
    get_recipes_batched,
    list_my_suggestions,
    list_recipe_manifest,
)
from canadian_food_guide.sync.attribution import reconcile_outcomes_and_backoff
from canadian_food_guide.sync.recipe_ingest import (
    delete_recipes,
    extract_list,
    parse_date,
    parse_dt,
    sha256_json,
    upsert_recipe,
)

META_WATERMARK, META_FINGERPRINT = "wfs_manifest_watermark", "plan_state_fingerprint"
_DAY_UPSERT = (
    "INSERT INTO wfs_meal_plan_days (plan_date,week_start_date,status,non_cooking_kind,"
    "non_cooking_label,effective_servings,is_hosting,synced_at) VALUES (?,?,?,?,?,?,?,?) "
    "ON CONFLICT (plan_date) DO UPDATE SET week_start_date=excluded.week_start_date,"
    "status=excluded.status,non_cooking_kind=excluded.non_cooking_kind,"
    "non_cooking_label=excluded.non_cooking_label,effective_servings=excluded.effective_servings,"
    "is_hosting=excluded.is_hosting,synced_at=excluded.synced_at"
)


def _sync_meal_plans(
    store: DietitianStore, payload: dict[str, Any], now: datetime
) -> tuple[int, int, int, list[dict[str, Any]]]:
    conn, w_cnt, d_cnt, dish_cnt, fp_rows = store.connection, 0, 0, 0, []
    for wk in extract_list(payload, "weeks", "mealPlans", "items"):
        wk_start = parse_date(wk.get("weekStartDate") or wk.get("week_start_date"))
        if wk_start is None:
            continue
        conn.execute("DELETE FROM wfs_meal_plan_weeks WHERE week_start_date = ?", [wk_start])
        conn.execute(
            "INSERT INTO wfs_meal_plan_weeks VALUES (?, ?, ?, ?, ?)",
            [wk_start, int(wk.get("weekOffset") or 0), str(wk.get("status") or "Draft"),
             json.dumps(wk.get("groceryExtras") or []), now],
        )
        w_cnt, fp_days = w_cnt + 1, []
        for day in wk.get("days") or []:
            plan_date = parse_date(day.get("date") or day.get("planDate"))
            if plan_date is None:
                continue
            status = str(day.get("status") or "Open")
            conn.execute("DELETE FROM wfs_meal_plan_dishes WHERE plan_date = ?", [plan_date])
            conn.execute(_DAY_UPSERT, [
                plan_date, wk_start, status, day.get("nonCookingKind"), day.get("nonCookingLabel"),
                day.get("effectiveServings"), bool(day.get("isHosting", False)), now,
            ])
            d_cnt, fp_dishes = d_cnt + 1, []
            for pos, dish in enumerate(day.get("dishes") or []):
                rid = str(dish.get("recipeId") or dish.get("id") or "")
                if not rid:
                    continue
                role = str(dish.get("role") or "main")
                conn.execute(
                    "INSERT INTO wfs_meal_plan_dishes VALUES (?, ?, ?, ?)",
                    [plan_date, pos, rid, role],
                )
                dish_cnt += 1
                fp_dishes.append({"p": pos, "r": rid, "role": role})
            fp_days.append({"d": plan_date.isoformat(), "s": status, "dishes": fp_dishes})
        fp_rows.append(
            {"w": wk_start.isoformat(), "s": str(wk.get("status") or "Draft"), "days": fp_days}
        )
    return w_cnt, d_cnt, dish_cnt, sorted(fp_rows, key=lambda x: x["w"])


def sync_wfs_state(
    store: DietitianStore, client: Any, *, full: bool = False, from_week_offset: int = -12,
    to_week_offset: int = 2, secret: str = "",
    enrich_fn: Callable[[DietitianStore], Any] | None = None,
) -> tuple[SyncSummary, AttributionSummary]:
    now, watermark = datetime.now(UTC), None if full else store.get_meta(META_WATERMARK)
    with client:
        entries = extract_list(
            list_recipe_manifest(client, updated_since=watermark, secret=secret),
            "entries", "recipes", "items",
        )
        existing = dict(
            store.connection.execute("SELECT id, updated_at FROM wfs_recipes").fetchall()
        )
        deleted_ids, active_ids, to_fetch, latest_ts = [], [], [], watermark or ""
        for entry in entries:
            rid = str(entry.get("id") or entry.get("recipeId") or "")
            if not rid:
                continue
            upd_str = str(entry.get("updatedAt") or entry.get("updated_at") or "")
            latest_ts = upd_str if upd_str and upd_str > latest_ts else latest_ts
            if entry.get("deleted") or entry.get("isDeleted") or entry.get("softDeleted"):
                deleted_ids.append(rid)
                continue
            active_ids.append(rid)
            upd_dt, cur_dt = parse_dt(upd_str), parse_dt(existing.get(rid))
            if full or rid not in existing or (upd_dt and (cur_dt is None or upd_dt > cur_dt)):
                to_fetch.append(rid)
        if full:
            deleted_ids.extend(rid for rid in existing if rid not in set(active_ids))
        deleted_count = delete_recipes(store, sorted(set(deleted_ids)))
        fetched = (
            get_recipes_batched(client, to_fetch, batch_size=10, secret=secret) if to_fetch else []
        )
        for rec in fetched:
            upsert_recipe(store, rec, now)
        mp_payload = get_meal_plans(
            client, from_week_offset=from_week_offset, to_week_offset=to_week_offset, secret=secret
        )
        w_cnt, d_cnt, dish_cnt, fp_weeks = _sync_meal_plans(store, mp_payload, now)
        interest = extract_list(
            get_historical_interest(client, secret=secret), "items", "recipes", "entries"
        )
        store.connection.execute("DELETE FROM wfs_historical_interest")
        for it in interest:
            if rid := str(it.get("recipeId") or it.get("id") or ""):
                store.connection.execute(
                    "INSERT INTO wfs_historical_interest VALUES (?, ?, ?, ?, ?, ?)",
                    [rid, int(it.get("interestCount") or it.get("count") or 0),
                     bool(it.get("isCurrentMatch", False)), it.get("generation"),
                     int(it.get("weeks") or 4), now],
                )
        sugg = extract_list(
            list_my_suggestions(client, secret=secret), "items", "suggestions", "entries"
        )
        store.connection.execute("DELETE FROM wfs_active_suggestions")
        fp_sugg = []
        for sg in sugg:
            if rid := str(sg.get("recipeId") or sg.get("id") or ""):
                store.connection.execute(
                    "INSERT INTO wfs_active_suggestions VALUES (?, ?, ?, ?, ?, ?, ?)",
                    [rid, str(sg.get("intent") or "boost"), sg.get("priority"),
                     parse_dt(sg.get("createdAt")), parse_dt(sg.get("updatedAt")),
                     parse_dt(sg.get("expiresAt")), now],
                )
                fp_sugg.append({"r": rid, "p": sg.get("priority"), "i": sg.get("intent")})
    fp = sha256_json({"weeks": fp_weeks, "suggestions": sorted(fp_sugg, key=lambda x: x["r"])})
    store.set_meta(META_FINGERPRINT, fp, now=now)
    store.set_meta(META_WATERMARK, latest_ts or now.isoformat(), now=now)
    attribution = reconcile_outcomes_and_backoff(store, now=now)
    if enrich_fn is not None:
        enrich_fn(store)
    return (
        SyncSummary(
            mode="full" if full else "incremental", manifest_count=len(entries),
            fetched_recipes=len(fetched), deleted_recipes=deleted_count, weeks_synced=w_cnt,
            days_synced=d_cnt, dishes_synced=dish_cnt, active_suggestions_count=len(sugg),
            plan_state_fingerprint=fp,
        ),
        attribution,
    )

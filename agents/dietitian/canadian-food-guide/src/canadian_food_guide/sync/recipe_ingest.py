from __future__ import annotations

import hashlib
import json
import re
from datetime import UTC, date, datetime
from typing import Any

from canadian_food_guide.db.store import DietitianStore

_ISO_DURATION_RE = re.compile(r"^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?$", re.IGNORECASE)
_NUMBER_RE = re.compile(r"(\d+(?:\.\d+)?)")
_RECIPE_COLS = (
    "id,updated_at,title,in_language,recipe_cuisine,recipe_category,servings,total_minutes,"
    "is_discoverable,cooked_suppressed,rotation_human_off,supper_suitable,rating,"
    "last_cooked_date,is_vegetarian_tag,suitable_for_diet_json,card_kcal,card_protein_g,"
    "card_fibre_g,card_sat_fat_g,card_sodium_mg,card_sugars_g,schema_org_json,content_hash,"
    "synced_at"
)
_RECIPE_UPSERT = (
    f"INSERT INTO wfs_recipes ({_RECIPE_COLS}) VALUES ({','.join('?' * 25)}) "
    "ON CONFLICT (id) DO UPDATE SET updated_at=excluded.updated_at,title=excluded.title,"
    "in_language=excluded.in_language,recipe_cuisine=excluded.recipe_cuisine,"
    "recipe_category=excluded.recipe_category,servings=excluded.servings,"
    "total_minutes=excluded.total_minutes,is_discoverable=excluded.is_discoverable,"
    "cooked_suppressed=excluded.cooked_suppressed,rotation_human_off=excluded.rotation_human_off,"
    "supper_suitable=excluded.supper_suitable,rating=excluded.rating,"
    "last_cooked_date=excluded.last_cooked_date,is_vegetarian_tag=excluded.is_vegetarian_tag,"
    "suitable_for_diet_json=excluded.suitable_for_diet_json,card_kcal=excluded.card_kcal,"
    "card_protein_g=excluded.card_protein_g,card_fibre_g=excluded.card_fibre_g,"
    "card_sat_fat_g=excluded.card_sat_fat_g,card_sodium_mg=excluded.card_sodium_mg,"
    "card_sugars_g=excluded.card_sugars_g,schema_org_json=excluded.schema_org_json,"
    "content_hash=excluded.content_hash,synced_at=excluded.synced_at"
)


def parse_duration_minutes(raw: Any) -> int | None:
    if isinstance(raw, (int, float)):
        return int(raw)
    match = _ISO_DURATION_RE.match(raw.strip()) if isinstance(raw, str) else None
    if not match:
        return None
    d, h, m = (int(g) if g else 0 for g in match.groups())
    return (d * 1440 + h * 60 + m) or None


def parse_float(raw: Any) -> float | None:
    if raw is None or isinstance(raw, bool):
        return None
    if isinstance(raw, (int, float)):
        return float(raw)
    match = _NUMBER_RE.search(str(raw))
    return float(match.group(1)) if match else None


def parse_dt(raw: Any) -> datetime | None:
    if isinstance(raw, datetime):
        return raw if raw.tzinfo else raw.replace(tzinfo=UTC)
    if isinstance(raw, str) and raw.strip():
        return datetime.fromisoformat(raw.strip().replace("Z", "+00:00"))
    return None


def parse_date(raw: Any) -> date | None:
    if isinstance(raw, date) and not isinstance(raw, datetime):
        return raw
    return date.fromisoformat(raw.strip()[:10]) if isinstance(raw, str) and raw.strip() else None


def sha256_json(payload: Any) -> str:
    raw = json.dumps(payload, sort_keys=True, separators=(",", ":"), default=str).encode("utf-8")
    return hashlib.sha256(raw).hexdigest()


def extract_list(payload: Any, *keys: str) -> list[dict[str, Any]]:
    if isinstance(payload, list):
        return [x for x in payload if isinstance(x, dict)]
    if isinstance(payload, dict):
        for key in keys:
            if isinstance(val := payload.get(key), list):
                return [x for x in val if isinstance(x, dict)]
    return []


def delete_recipes(store: DietitianStore, recipe_ids: list[str]) -> int:
    if not recipe_ids:
        return 0
    ph = ",".join("?" for _ in recipe_ids)
    targets = (
        ("wfs_recipe_supplies", "recipe_id"), ("recipe_supply_enrichment", "recipe_id"),
        ("recipe_culinary_enrichment", "recipe_id"), ("recipe_cfg_features", "recipe_id"),
        ("wfs_recipes", "id"),
    )
    for table, col in targets:
        store.connection.execute(f"DELETE FROM {table} WHERE {col} IN ({ph})", recipe_ids)
    return len(recipe_ids)


def upsert_recipe(store: DietitianStore, raw: dict[str, Any], now: datetime) -> None:
    rid = str(raw.get("id") or raw.get("recipeId") or "")
    if not rid:
        return
    card = raw.get("schemaOrg") if isinstance(raw.get("schemaOrg"), dict) else raw
    nut = card.get("nutrition") if isinstance(card.get("nutrition"), dict) else {}
    diets = card.get("suitableForDiet") or []
    diets = [diets] if isinstance(diets, str) else diets
    is_veg = any("vegetarian" in str(d).lower() or "vegan" in str(d).lower() for d in diets)
    chash = str(raw.get("contentHash") or raw.get("content_hash") or sha256_json(card))
    cat = card.get("recipeCategory")
    store.connection.execute(_RECIPE_UPSERT, [
        rid, parse_dt(raw.get("updatedAt") or raw.get("updated_at")),
        str(card.get("name") or raw.get("title") or rid), card.get("inLanguage"),
        str(card.get("recipeCuisine") or "Other"), str(cat) if cat is not None else None,
        parse_float(card.get("recipeYield")) or 2.0,
        parse_duration_minutes(card.get("totalTime")),
        bool(raw.get("isDiscoverable", True)), bool(raw.get("cookedSuppressed", False)),
        bool(raw.get("rotationHumanOff", False)), bool(raw.get("supperSuitable", True)),
        int(raw.get("rating") or 0),
        parse_date(raw.get("lastCookedDate") or raw.get("last_cooked_date")),
        is_veg, json.dumps(diets), parse_float(nut.get("calories")),
        parse_float(nut.get("proteinContent")), parse_float(nut.get("fiberContent")),
        parse_float(nut.get("saturatedFatContent")), parse_float(nut.get("sodiumContent")),
        parse_float(nut.get("sugarContent")), json.dumps(card), chash, now,
    ])
    store.connection.execute("DELETE FROM wfs_recipe_supplies WHERE recipe_id = ?", [rid])
    for ordinal, item in enumerate(card.get("supply") or []):
        if isinstance(item, str):
            raw_name, q_val, q_unit = item, None, None
        elif isinstance(item, dict):
            raw_name = str(item.get("name") or "")
            q_val = parse_float(item.get("requiredQuantity"))
            q_unit = item.get("unitCode") or item.get("unitText")
        else:
            continue
        store.connection.execute(
            "INSERT INTO wfs_recipe_supplies VALUES (?, ?, ?, ?, ?)",
            [rid, ordinal, raw_name, q_val, str(q_unit) if q_unit is not None else None],
        )

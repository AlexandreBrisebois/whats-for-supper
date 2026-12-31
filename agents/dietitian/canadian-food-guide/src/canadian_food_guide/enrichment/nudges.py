from __future__ import annotations

import json
import uuid
from datetime import UTC, datetime

from canadian_food_guide.curation.schemas import (
    CandidateFeatureCard,
    ExtractedNudgeTags,
    NudgeCreateRequest,
    NudgeItem,
    NudgeListResponse,
)
from canadian_food_guide.db.store import DietitianStore
from canadian_food_guide.enrichment.cnf_matcher import norm_text

_PROTEIN_KW: dict[str, tuple[str, ...]] = {
    "fish_seafood": (
        "salmon", "saumon", "fish", "poisson", "cod", "morue", "trout", "truite", "tuna",
    ),
    "plant_legume_soy": (
        "tofu", "lentil", "lentille", "chickpea", "pois chiche", "bean", "haricot", "veg", "plant",
    ),
    "lean_poultry": ("chicken", "poulet", "turkey", "dinde"),
    "lean_red_meat_pork": ("beef", "boeuf", "pork", "porc", "lamb", "agneau", "steak"),
    "egg_dairy_veg": ("egg", "oeuf", "halloumi", "paneer", "ricotta", "feta"),
}
_APPLIANCE_KW: dict[str, tuple[str, ...]] = {
    "oven": ("oven", "four", "sheet pan", "plaque", "roast", "rotir"),
    "slow_cooker": ("slow cooker", "mijoteuse", "crockpot"),
    "grill": ("grill", "bbq", "barbecue"),
    "stovetop": ("stovetop", "skillet", "poele", "wok", "pot", "casserole"),
}
_FORMAT_KW: dict[str, tuple[str, ...]] = {
    "bowl": ("bowl", "bol"),
    "taco_texmex": ("taco", "fajita", "quesadilla", "enchilada", "tex-mex"),
    "pasta": ("pasta", "pate", "spaghetti", "rigatoni", "penne", "orzo", "lasagn"),
    "soup_stew": ("soup", "soupe", "stew", "mijote", "chili", "ramen"),
    "handheld_wrap": ("burger", "wrap", "pita", "sandwich", "bao"),
    "sheet_pan_grill": ("sheet pan", "plaque", "skewer", "brochette"),
    "skillet_stirfry_curry": ("curry", "cari", "stir-fry", "stir fry", "saute"),
}
_CUISINE_KW = (
    "italian", "mexican", "thai", "indian", "greek", "french", "japanese",
    "korean", "moroccan", "mediterranean", "chinese", "vietnamese", "spanish",
    "middle eastern", "canadian", "asian",
)


def extract_nudge_tags(note: str) -> ExtractedNudgeTags:
    n = norm_text(note)
    proteins = [k for k, kws in _PROTEIN_KW.items() if any(kw in n for kw in kws)]
    appliances = [k for k, kws in _APPLIANCE_KW.items() if any(kw in n for kw in kws)]
    formats = [k for k, kws in _FORMAT_KW.items() if any(kw in n for kw in kws)]
    cuisines = [c.title() for c in _CUISINE_KW if c in n]
    quick = any(
        k in n for k in ("quick", "fast", "rapide", "weeknight", "semaine", "30 min", "25 min")
    )
    sheet = any(
        k in n for k in ("sheet pan", "sheet-pan", "one-pot", "one pot", "plaque", "tout-en-un")
    )
    comfort = any(k in n for k in ("comfort", "reconfort", "cozy", "hearty", "warm", "chaud"))
    return ExtractedNudgeTags(
        protein_families=proteins,
        appliances=appliances,
        meal_formats=formats,
        cuisines=cuisines,
        quick_preferred=quick,
        sheet_pan_preferred=sheet,
        comfort_preferred=comfort,
    )


def _row_to_item(store: DietitianStore, row: tuple) -> NudgeItem:
    nid, created_at, note, scope, expires_at, max_slots, tags_json, status = row
    link_rows = store.connection.execute(
        "SELECT round_id, elevated_pick_count FROM suggestion_round_nudges WHERE nudge_id = ?",
        [nid],
    ).fetchall()
    round_ids = [str(r[0]) for r in link_rows]
    elevated_sum = sum(int(r[1]) for r in link_rows)
    cooked_count = 0
    if round_ids:
        crow = store.connection.execute(
            "SELECT COUNT(*) FROM suggestion_round_items "
            "WHERE round_id = ANY(?) AND nudge_elevated AND outcome_status = 'cooked'",
            [round_ids],
        ).fetchone()
        cooked_count = int(crow[0]) if crow else 0
    tags_data = json.loads(tags_json) if isinstance(tags_json, str) else (tags_json or {})
    return NudgeItem(
        nudge_id=str(nid),
        created_at=created_at.isoformat() if hasattr(created_at, "isoformat") else str(created_at),
        note=str(note),
        scope=str(scope),
        expires_at=expires_at.isoformat() if expires_at and hasattr(expires_at, "isoformat") else (
            str(expires_at) if expires_at else None
        ),
        max_slots=int(max_slots),
        extracted_tags=ExtractedNudgeTags.model_validate(tags_data),
        status=str(status),
        linked_round_ids=round_ids,
        elevated_pick_count=elevated_sum,
        cooked_count=cooked_count,
    )


_NUDGE_COLS = (
    "nudge_id, created_at, note, scope, expires_at, max_slots, extracted_tags_json, status"
)


def create_nudge(store: DietitianStore, req: NudgeCreateRequest) -> NudgeItem:
    nid = f"nudge-{uuid.uuid4().hex[:12]}"
    now = datetime.now(UTC)
    tags = extract_nudge_tags(req.note)
    exp = datetime.fromisoformat(req.expires_at.replace("Z", "+00:00")) if req.expires_at else None
    store.connection.execute(
        "INSERT INTO operator_nudges VALUES (?, ?, ?, ?, ?, ?, ?, 'queued')",
        [nid, now, req.note.strip(), req.scope, exp, req.max_slots, tags.model_dump_json()],
    )
    row = store.connection.execute(
        f"SELECT {_NUDGE_COLS} FROM operator_nudges WHERE nudge_id = ?", [nid]
    ).fetchone()
    assert row is not None
    return _row_to_item(store, row)


def list_nudges(store: DietitianStore, *, status: str = "all") -> NudgeListResponse:
    if status == "all":
        rows = store.connection.execute(
            f"SELECT {_NUDGE_COLS} FROM operator_nudges ORDER BY created_at DESC"
        ).fetchall()
    else:
        rows = store.connection.execute(
            f"SELECT {_NUDGE_COLS} FROM operator_nudges WHERE status = ? ORDER BY created_at DESC",
            [status],
        ).fetchall()
    return NudgeListResponse(items=[_row_to_item(store, r) for r in rows])


def cancel_nudge(store: DietitianStore, nudge_id: str) -> NudgeItem | None:
    row = store.connection.execute(
        "SELECT nudge_id FROM operator_nudges WHERE nudge_id = ?", [nudge_id]
    ).fetchone()
    if not row:
        return None
    store.connection.execute(
        "UPDATE operator_nudges SET status = 'cancelled' WHERE nudge_id = ?", [nudge_id]
    )
    full = store.connection.execute(
        f"SELECT {_NUDGE_COLS} FROM operator_nudges WHERE nudge_id = ?", [nudge_id]
    ).fetchone()
    return _row_to_item(store, full) if full else None


def active_nudges_for_round(
    store: DietitianStore, *, now: datetime | None = None
) -> list[NudgeItem]:
    ref = now or datetime.now(UTC)
    rows = store.connection.execute(
        f"SELECT {_NUDGE_COLS} FROM operator_nudges "
        "WHERE status IN ('queued', 'active') AND (expires_at IS NULL OR expires_at >= ?) "
        "ORDER BY created_at ASC",
        [ref],
    ).fetchall()
    return [_row_to_item(store, r) for r in rows]


def score_nudge_affinity(card: CandidateFeatureCard, nudges: list[NudgeItem]) -> float:
    if not nudges:
        return 0.0
    best = 0.0
    for nudge in nudges:
        t = nudge.extracted_tags
        s = 0.0
        if card.protein_family in t.protein_families:
            s += 10.0
        if card.meal_format in t.meal_formats:
            s += 8.0
        if card.cuisine in t.cuisines:
            s += 8.0
        if any(a in card.appliances_used for a in t.appliances):
            s += 4.0
        if t.quick_preferred and card.total_minutes is not None and card.total_minutes <= 35:
            s += 5.0
        if t.sheet_pan_preferred and card.is_sheet_pan_or_one_pot:
            s += 6.0
        if t.comfort_preferred and (
            card.is_batch_friendly or card.meal_format in {"soup_stew", "pasta"}
        ):
            s += 5.0
        if s > best:
            best = s
    return round(best, 2)

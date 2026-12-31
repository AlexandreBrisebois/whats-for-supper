from __future__ import annotations

import re
from typing import Any

from canadian_food_guide.enrichment.cnf_matcher import norm_text

DARK_GREEN_KEYS = (
    "spinach", "epinard", "broccoli", "brocoli", "kale", "chou frise", "bok choy",
    "pak-choi", "arugula", "roquette", "rapini", "edamame", "asparagus", "asperge",
)
ORANGE_VEG_KEYS = (
    "carrot", "carotte", "sweet potato", "patate douce", "squash", "courge",
    "butternut", "pumpkin", "citrouille", "red pepper", "poivron rouge",
)
WHOLE_GRAIN_KEYS = (
    "quinoa", "brown rice", "riz brun", "wild rice", "riz sauvage", "barley", "orge",
    "oats", "avoine", "farro", "bulgur", "boulgour", "whole grain", "grains entiers",
    "whole wheat", "ble entier", "soba", "sarrasin",
)
PROCESSED_MEAT_KEYS = (
    "bacon", "sausage", "saucisse", "chorizo", "ham", "jambon",
    "salami", "pepperoni", "prosciutto", "pancetta", "hot dog",
)
ALLERGEN_RULES: dict[str, tuple[str, ...]] = {
    "shellfish": ("shrimp", "crevette", "lobster", "homard", "crab", "crabe",
                  "scallop", "petoncle", "mussel", "moule", "clam", "prawn"),
    "fish": ("salmon", "saumon", "cod", "morue", "tilapia", "trout", "truite", "tuna", "thon",
             "haddock", "aiglefin", "halibut", "fletan", "sole", "anchov", "anchois",
             "fish sauce", "sauce poisson"),
    "peanut": ("peanut", "arachide"),
    "tree_nut": ("walnut", "noix de grenoble", "almond", "amande", "cashew", "cajou", "pecan",
                 "pacane", "pistachio", "pistache", "pine nut", "noix de pin",
                 "hazelnut", "noisette"),
    "sesame": ("sesame", "tahini"),
    "soy": ("tofu", "edamame", "soy", "soya", "soja", "miso", "tamari", "tempeh", "hoisin"),
    "dairy_lactose": ("milk", "lait", "cream", "creme", "cheese", "fromage", "butter", "beurre",
                      "yogurt", "yogourt", "ricotta", "mozzarella", "cheddar", "feta", "parmesan",
                      "grana padano", "halloumi", "paneer"),
    "egg": ("egg", "oeuf", "mayonnaise"),
    "wheat_gluten": ("pasta", "pate", "rigatoni", "spaghetti", "linguine", "penne", "macaroni",
                     "farfalle", "orzo", "couscous", "bulgur", "boulgour", "flour", "farine",
                     "bread", "pain", "pita", "tortilla", "naan", "panko", "chapelure", "ramen",
                     "udon", "wonton", "soy sauce", "sauce soya", "seitan", "barley", "orge"),
    "pork": ("pork", "porc", "bacon", "ham", "jambon", "sausage", "saucisse",
             "chorizo", "prosciutto", "pancetta", "pepperoni"),
    "red_meat": ("beef", "boeuf", "lamb", "agneau", "veal", "veau", "steak", "bison"),
    "poultry": ("chicken", "poulet", "turkey", "dinde", "duck", "canard"),
}
ALCOHOL_TOKENS = (
    "wine", "vin blanc", "vin rouge", "cooking wine", "beer", "biere",
    "mirin", "sake", "brandy", "bourbon", "vodka",
)
HOT_SPICE_KEYS = (
    "sriracha", "jalapeno", "chili", "piment", "cayenne", "gochujang", "harissa",
    "chipotle", "sambal", "piri", "buffalo", "hot sauce", "sauce piquante",
)
MED_SPICE_KEYS = (
    "curry", "cari", "tikka", "garam masala", "jerk", "cajun", "fajita", "taco",
    "chorizo", "ginger", "gingembre",
)
_QUOTED_FRITES_RE = re.compile(r"[«\"']\s*frites\s*[»\"']", re.IGNORECASE)
_DEEP_FRY_RE = re.compile(
    r"\b(deep[\s-]fry|grande friture|frire|frit|frite|frits|frites|"
    r"katsu|tonkatsu|karaage|tempura|beignet)\b"
)
_STRIP_VINEGAR_RE = re.compile(
    r"\b(vinaigre\s*(de\s+vin(\s+(blanc|rouge))?|balsamique|de\s+riz|de\s+cidre)?|"
    r"(red\s+wine|white\s+wine|rice|cider|balsamic|sherry)?\s*vinegar)\b"
)
_STRIP_SPICE_RE = re.compile(r"\b(spice|spices|epice|epices|seasoning|assaisonnement)\b")


def classify_plate_pillar(norm_name: str, cnf_item: dict[str, Any] | None) -> str:
    if not cnf_item:
        return "pantry_or_unmatched"
    grp, en_n, fr_n = int(cnf_item["grp"]), cnf_item["en_n"], cnf_item["fr_n"]
    if grp == 11 or (grp == 9 and "juice" not in en_n and "jus" not in fr_n):
        if any(k in norm_name for k in DARK_GREEN_KEYS):
            return "produce_dark_green"
        return "produce_orange" if any(k in norm_name for k in ORANGE_VEG_KEYS) else "produce_other"
    if grp in (20, 18, 8):
        whole = any(k in norm_name for k in WHOLE_GRAIN_KEYS) or any(
            k in en_n for k in ("quinoa", "brown", "whole", "oats", "barley", "bulgur")
        )
        if not whole:
            return "grain_refined"
        ww = "whole wheat" in norm_name or "ble entier" in norm_name
        return "grain_whole_wheat" if ww else "grain_intact_whole"
    if grp == 15:
        return "protein_fish_seafood"
    if grp == 16:
        return "protein_legume_soy"
    if grp == 12:
        return "protein_nut_seed"
    if grp == 7 or any(k in norm_name for k in PROCESSED_MEAT_KEYS):
        return "protein_processed_meat"
    if grp == 5:
        return "protein_poultry"
    if grp == 1:
        is_sat = any(k in en_n for k in ("butter", "cream"))
        return "fat_saturated_dairy" if is_sat else "protein_egg_dairy"
    if grp in (13, 10, 17):
        return "protein_red_meat"
    if grp == 4:
        unsat = ("olive", "canola", "sesame", "avocado", "sunflower", "soybean")
        return "fat_unsaturated_oil" if any(k in en_n for k in unsat) else "fat_other"
    if grp in (19, 14) or (grp == 9 and ("juice" in en_n or "jus" in fr_n)):
        return "free_sugar_or_beverage"
    return "condiment_or_other"


def extract_supply_allergens(raw_name: str) -> list[str]:
    nl = norm_text(raw_name)
    if not nl:
        return []
    padded = f" {nl} "
    flags = [
        flag for flag, kws in ALLERGEN_RULES.items()
        if any(f" {kw}" in padded or f"{kw} " in padded or nl == kw for kw in kws)
    ]
    if not (_STRIP_VINEGAR_RE.search(nl) or _STRIP_SPICE_RE.search(nl)):
        if any(re.search(rf"\b{re.escape(tok)}\b", nl) for tok in ALCOHOL_TOKENS):
            flags.append("alcohol")
    return flags


def detect_meal_format(title: str) -> str:
    t = norm_text(title)
    rules = (
        ("bowl", ("bowl", "bol")),
        ("taco_texmex", ("taco", "fajita", "quesadilla", "enchilada", "tostada", "chilaquiles")),
        ("pasta", ("pasta", "rigatoni", "spaghetti", "linguine", "penne", "macaroni", "farfalle",
                   "orzo", "pappardelle", "gemelli", "cavatappi", "conchiglie", "lasagn",
                   "pates", "mafalda")),
        ("soup_stew", ("soup", "soupe", "ramen", "chili", "mijote", "stew")),
        ("handheld_wrap", ("burger", "sandwich", "pita", "wrap", "bao", "gyros")),
        ("sheet_pan_grill", ("plaque", "sheet", "skewer", "brochette")),
        ("skillet_stirfry_curry", ("curry", "cari", "masala", "stir-fry", "stir fry",
                                   "saute", "pad ", "tao")),
    )
    for fmt, kws in rules:
        if any(k in t for k in kws):
            return fmt
    return "plated_entree"


def extract_culinary_profile(title: str, schema_org: dict[str, Any]) -> dict[str, Any]:
    title_clean = _QUOTED_FRITES_RE.sub(" ", title or "")
    title_n = norm_text(title_clean)
    steps = " ".join((s.get("text") or "") if isinstance(s, dict) else str(s)
                     for s in (schema_org.get("recipeInstructions") or []))
    tools = " ".join((t.get("name") or "") if isinstance(t, dict) else str(t)
                     for t in (schema_org.get("tool") or []))
    full = norm_text(_QUOTED_FRITES_RE.sub(" ", f"{title_clean} {tools} {steps}"))
    supplies = schema_org.get("supply") or []
    sup_n = norm_text(" ".join((s.get("name") or "") for s in supplies))
    fried = bool(_DEEP_FRY_RE.search(title_n) or _DEEP_FRY_RE.search(full))
    m_rules = (
        ("oven_roasted_or_baked", ("baking sheet", "plaque de cuisson", "roast", "rotir",
                                   "au four", "bake")),
        ("grilled", ("grill", "bbq", "barbecue")),
        ("stir_fried", ("stir-fry", "stir fry", "sauter", "wok")),
        ("simmered_or_braised", ("simmer", "mijoter", "braise", "braiser")),
        ("steamed_or_poached", ("steam", "vapeur", "poach", "pocher")),
    )
    methods = (["deep_fried"] if fried else []) + [
        name for name, kws in m_rules if any(k in full for k in kws)
    ]
    a_rules = (
        ("oven", ("oven", "four", "baking sheet", "plaque de cuisson", "broil")),
        ("stovetop", ("pan", "poele", "pot", "casserole", "chaudron", "skillet", "wok", "boil")),
        ("grill", ("bbq", "barbecue")),
        ("slow_cooker", ("slow cooker", "mijoteuse")),
        ("blender_processor", ("blender", "melangeur", "food processor", "robot culinaire")),
    )
    appliances = [name for name, kws in a_rules if any(k in full for k in kws)]
    hot = any(k in title_n or k in sup_n for k in HOT_SPICE_KEYS)
    med = any(k in title_n or k in sup_n for k in MED_SPICE_KEYS)
    sep = any(k in full for k in ("on the side", "a part", "pour servir", "to serve",
                                  "garnir", "drizzle", "topping", "garniture"))
    dairy = any(k in full for k in ("sour cream", "creme sure", "feta", "parmesan",
                                    "cheese", "fromage", "yogurt", "yogourt"))
    spice = hot or any(k in full for k in ("jalapeno", "sriracha", "hot sauce", "chili", "piment"))
    raw_kws = ("tartare", "ceviche", "raw fish", "poisson cru",
               "unpasteurized", "non pasteurise", "oeuf cru", "raw egg")
    return {
        "meal_format": detect_meal_format(title),
        "cooking_methods": methods or ["stovetop_saute_or_boil"],
        "appliances_used": appliances or ["stovetop"],
        "spice_level": "hot" if hot else ("medium" if med else "mild"),
        "has_separable_spice": bool(spice and (sep or "taco" in title_n or "bowl" in title_n)),
        "has_separable_dairy": bool(dairy and (sep or "taco" in title_n or "bowl" in title_n)),
        "is_deep_fried": fried,
        "is_sheet_pan_or_one_pot": any(k in title_n for k in (
            "sheet", "sur une plaque", "one-pot", "one-pan", "tout-en-un")),
        "is_deconstructable_family": any(k in title_n for k in (
            "bowl", "bol", "taco", "fajita", "pita", "wrap", "skewer",
            "brochette", "burger", "rouleau", "salade")),
        "is_batch_friendly": any(k in title_n for k in (
            "soup", "soupe", "chili", "stew", "mijote", "curry", "cari",
            "lasagn", "gratin", "bolognese", "bolognaise", "macaroni", "rigatoni")),
        "has_cooking_alcohol": any(
            "alcohol" in extract_supply_allergens(s.get("name") or "") for s in supplies
        ),
        "has_raw_or_unpasteurized_risk": any(k in full for k in raw_kws),
    }

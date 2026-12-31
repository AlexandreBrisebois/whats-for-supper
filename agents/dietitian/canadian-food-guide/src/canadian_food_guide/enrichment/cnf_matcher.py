from __future__ import annotations

import re
from typing import Any

from canadian_food_guide.db.store import DietitianStore
from canadian_food_guide.enrichment.cnf_lexicon import (
    COUNT_WEIGHT_HINTS,
    MASS_TO_G,
    MEAT_KW,
    NAMED_UNITS,
    OIL_KW,
    PASTE_GUARDS,
    PIN_GROUPS,
    SKIP_TO_TASTE,
    STOP_WORDS,
    TAXONOMY_PREFIXES,
    UNITLESS_SMALL,
    VOLUME_TO_ML,
    norm_text,
    singular_token,
)

_CONF = {"pin": 0.98, "token_gated": 0.80, "pantry_skip": 1.0, "unmatched": 0.0}


class CnfMatcher:
    def __init__(self, store: DietitianStore) -> None:
        self._index: list[dict[str, Any]] = []
        self._token_to_foods: dict[str, list[int]] = {}
        self._pins: dict[str, dict[str, Any]] = {}
        self._ml_density: dict[int, float] = {}
        self._unit_weight: dict[int, float] = {}
        self._cache: dict[str, tuple[dict[str, Any] | None, str, float]] = {}
        self._load(store)

    def _load(self, store: DietitianStore) -> None:
        sql = (
            "SELECT Food_Code, CNF_Food_Group_Code, Food_Source_Code, Food_Description_EN, "
            "Food_Description_FR, COALESCE(Alternate_Description_EN, ''), "
            "COALESCE(Alternate_Description_FR, '') FROM cnf.food_name"
        )
        for idx, (code, grp, src, en, fr, alt_en, alt_fr) in enumerate(
            store.connection.execute(sql).fetchall()
        ):
            en_n, fr_n = norm_text(en), norm_text(fr)
            en_p = [norm_text(p) for p in (en or "").split(",") if p.strip()]
            fr_p = [norm_text(p) for p in (fr or "").split(",") if p.strip()]
            s_en = en_p[1] if len(en_p) > 1 and en_p[0] in TAXONOMY_PREFIXES else (
                en_p[0] if en_p else "")
            s_fr = fr_p[1] if len(fr_p) > 1 and fr_p[0] in TAXONOMY_PREFIXES else (
                fr_p[0] if fr_p else "")
            en_t = {singular_token(t) for t in en_n.split() if len(t) > 1}
            fr_t = {singular_token(t) for t in fr_n.split() if len(t) > 1}
            alt_t = {singular_token(t) for t in f"{norm_text(alt_en)} {norm_text(alt_fr)}".split()
                     if len(t) > 1}
            e = {"code": int(code), "grp": int(grp), "src": int(src), "en": en, "fr": fr,
                 "en_n": en_n, "fr_n": fr_n, "en_toks": en_t, "fr_toks": fr_t, "alt_toks": alt_t,
                 "head_en": singular_token(s_en.split()[0]) if s_en else "",
                 "head_fr": singular_token(s_fr.split()[0]) if s_fr else "", "len": len(en_t)}
            self._index.append(e)
            for tok in en_t | fr_t | alt_t:
                self._token_to_foods.setdefault(tok, []).append(idx)
        for desc, keys in PIN_GROUPS:
            dp = desc.lower()
            hit = next((e for e in self._index if (e["en"] or "").lower() == dp), None)
            if not hit:
                ws = norm_text(dp).split()[:3]
                hit = next((e for e in self._index if (e["en"] or "").lower().startswith(
                    dp.split(",")[0]) and all(w in e["en_n"] for w in ws)), None)
            if hit:
                for key in keys:
                    self._pins[key] = hit
        self._pin_keys = sorted(self._pins, key=lambda k: (-len(k.split()), -len(k)))
        self._almond_bev = next((e for e in self._index if "almond" in e["en_n"] and
                                 "beverage" in e["en_n"]), None)
        self._coco_milk = next((e for e in self._index if "coconut milk" in e["en_n"]), None)
        m_sql = (
            "SELECT mwc.Food_Code, mn.Measure_Description_and_Unit_EN, "
            "mwc.Measure_Weight_Conversion FROM cnf.measure_weight_conversion mwc "
            "JOIN cnf.measure_name mn USING (Measure_Code) WHERE mwc.Measure_Type_Code = 6"
        )
        for fc, desc, grams in store.connection.execute(m_sql).fetchall():
            if not grams or grams <= 0:
                continue
            dl = (desc or "").lower()
            m_ml = re.match(r"^(\d+(?:\.\d+)?)\s*ml\b", dl)
            if m_ml and float(m_ml.group(1)) > 0:
                self._ml_density.setdefault(int(fc), float(grams) / float(m_ml.group(1)))
            elif any(k in dl for k in ("1 medium", "1 unit", "1 clove", "1 breast",
                                       "1 fillet", "1 fruit", "1 egg")):
                self._unit_weight.setdefault(int(fc), float(grams))

    def match(self, raw_name: str) -> tuple[dict[str, Any] | None, str, float]:
        n = norm_text(raw_name)
        if not n or n in SKIP_TO_TASTE:
            return None, "pantry_skip", _CONF["pantry_skip"]
        if n in self._cache:
            return self._cache[n]
        ns = " ".join(singular_token(t) for t in n.split())
        if ("almond milk" in ns or "lait d amande" in ns) and self._almond_bev:
            res: tuple[dict[str, Any] | None, str, float] = (self._almond_bev, "pin", _CONF["pin"])
        elif ("coconut milk" in ns or "lait de coco" in ns) and self._coco_milk:
            res = (self._coco_milk, "pin", _CONF["pin"])
        else:
            res = self._match_pin_or_token(n, f" {ns} ")
        self._cache[n] = res
        return res

    def _match_pin_or_token(self, n: str, pad: str) -> tuple[dict[str, Any] | None, str, float]:
        for pk in self._pin_keys:
            if f" {' '.join(singular_token(t) for t in pk.split())} " in pad:
                if pk == "pate" and any(w in pad for w in PASTE_GUARDS):
                    continue
                return self._pins[pk], "pin", _CONF["pin"]
        q_set = {singular_token(t) for t in n.split() if len(t) > 2 and t not in STOP_WORDS}
        if not q_set:
            return None, "unmatched", _CONF["unmatched"]
        oil_ok, meat_ok = bool(q_set & OIL_KW), bool(q_set & MEAT_KW)
        best, best_sc = None, -1.0
        for idx in {i for qt in q_set for i in self._token_to_foods.get(qt, ())}:
            it = self._index[idx]
            g = it["grp"]
            if g in (3, 21) or (g == 4 and not oil_ok) or (g in (5, 7, 10, 13, 17) and not meat_ok):
                continue
            ov = max(len(q_set & it["en_toks"]), len(q_set & it["fr_toks"]),
                     len(q_set & it["alt_toks"]))
            if not ov:
                continue
            sc = ov * 3.0 + (ov / len(q_set)) * 4.0 - 0.15 * max(0, it["len"] - len(q_set))
            sc += 3.5 if (it["head_en"] in q_set or it["head_fr"] in q_set) else 0.0
            sc += 0.8 if ({"raw", "cru", "crue"} & (it["en_toks"] | it["fr_toks"])) else 0.0
            sc += 0.5 if it["src"] in (37, 0, 1, 28) else 0.0
            if sc > best_sc:
                best_sc, best = sc, it
        return (best, "token_gated", _CONF["token_gated"]) if (best and best_sc >= 5.0) else (
            None, "unmatched", _CONF["unmatched"])

    def estimate_grams(
        self, raw_name: str, q_val: float | None, q_unit: str | None, cnf: dict[str, Any] | None
    ) -> tuple[float | None, str]:
        if q_val is None or q_val <= 0:
            return None, "unquantified"
        val, u, fc = float(q_val), norm_text(q_unit or ""), (cnf["code"] if cnf else None)
        if u in MASS_TO_G:
            return val * MASS_TO_G[u], "metric_mass"
        if u in VOLUME_TO_ML:
            has_d = bool(fc and fc in self._ml_density)
            dens = max(0.2, min(1.4, self._ml_density.get(fc, 1.0))) if fc else 1.0
            return val * VOLUME_TO_ML[u] * dens, ("cnf_density_ml" if has_d else "water_equiv_ml")
        if u in NAMED_UNITS:
            return val * NAMED_UNITS[u], "named_culinary_unit"
        if u:
            return None, "unquantified"
        n = norm_text(raw_name)
        ns = " ".join(singular_token(t) for t in n.split())
        if val >= 15.0 and not any(k in ns or k in n for k in UNITLESS_SMALL):
            return val, "unitless_gram_guard"
        for keys, weight in COUNT_WEIGHT_HINTS:
            if any(k in ns or k in n for k in keys):
                return val * weight, "culinary_piece_hint"
        if cnf and cnf["grp"] == 2:
            return val * 5.0, "culinary_piece_hint"
        if fc and fc in self._unit_weight:
            return val * min(200.0, self._unit_weight[fc]), "cnf_unit_weight"
        return val * 50.0, "default_unit_fallback"


__all__ = ["CnfMatcher", "norm_text", "singular_token"]

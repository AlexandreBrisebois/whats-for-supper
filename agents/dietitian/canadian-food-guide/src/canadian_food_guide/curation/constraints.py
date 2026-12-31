from __future__ import annotations

from canadian_food_guide.curation.schemas import (
    AnonymousHouseholdRubric,
    CompiledConstraints,
    SqlSafetyFilter,
)
from canadian_food_guide.family_profile import FamilyProfile, MemberProfile

_ALLERGEN_KEYWORDS: tuple[tuple[str, str], ...] = (
    ("peanut", "peanut"),
    ("tree nut", "tree_nut"),
    ("almond", "tree_nut"),
    ("walnut", "tree_nut"),
    ("cashew", "tree_nut"),
    ("pecan", "tree_nut"),
    ("pistachio", "tree_nut"),
    ("hazelnut", "tree_nut"),
    ("sesame", "sesame"),
    ("shellfish", "shellfish"),
    ("shrimp", "shellfish"),
    ("prawn", "shellfish"),
    ("crab", "shellfish"),
    ("lobster", "shellfish"),
    ("scallop", "shellfish"),
    ("mussel", "shellfish"),
    ("clam", "shellfish"),
    ("oyster", "shellfish"),
    ("dairy", "dairy_lactose"),
    ("lactose", "dairy_lactose"),
    ("milk", "dairy_lactose"),
    ("cheese", "dairy_lactose"),
    ("cream", "dairy_lactose"),
    ("butter", "dairy_lactose"),
    ("gluten", "wheat_gluten"),
    ("wheat", "wheat_gluten"),
    ("celiac", "wheat_gluten"),
    ("soy", "soy"),
    ("soya", "soy"),
    ("egg", "egg"),
    ("mustard", "mustard"),
    ("sulfite", "sulfite"),
    ("sulphite", "sulfite"),
    ("fish", "fish"),
)

_VEG_PATTERNS = frozenset({"vegetarian", "vegan"})
_PESC_PATTERNS = frozenset({"pescatarian", "vegetarian", "vegan"})
_NO_PORK_PATTERNS = frozenset({"no_pork", "no pork", "halal", "kosher"})
_PREGNANCY_FLAGS = frozenset({"pregnant", "could_become_pregnant"})


def _map_allergen_tag(raw_item: str) -> str | None:
    lowered = raw_item.strip().lower()
    for keyword, tag in _ALLERGEN_KEYWORDS:
        if keyword in lowered:
            return tag
    return None


def _is_active_supper_member(member: MemberProfile, *, weekend_open: bool) -> bool:
    if member.eats_supper == "always":
        return True
    if member.eats_supper == "weeknights":
        return True
    if member.eats_supper == "weekends_only":
        return weekend_open
    return False


def extract_profile_sentinels(profile: FamilyProfile | None) -> tuple[str, ...]:
    """Return every private string from a FamilyProfile for zero-leakage checks."""
    if profile is None:
        return ()
    seen: dict[str, None] = {}

    def _add(value: str | None) -> None:
        if value and value.strip():
            seen[value.strip()] = None

    for member in profile.members:
        _add(member.label)
        for allergy in member.allergies:
            _add(allergy.item)
        for intolerance in member.intolerances:
            _add(intolerance.item)
            _add(intolerance.preferred_swap)
        for condition in member.medical_conditions:
            _add(condition.condition)
            _add(condition.notes)
        for pref_item in member.preferences.likes:
            _add(pref_item)
        for pref_item in member.preferences.dislikes:
            _add(pref_item)
        for note in member.preferences.texture_notes:
            _add(note)
    return tuple(seen.keys())


def assert_zero_sentinel_leakage(payload_text: str, profile: FamilyProfile | None) -> None:
    """Raise ValueError without echoing values if any profile sentinel appears in text."""
    lowered_payload = payload_text.lower()
    for idx, sentinel in enumerate(extract_profile_sentinels(profile)):
        if sentinel.lower() in lowered_payload:
            raise ValueError(f"Zero-PII violation: profile sentinel index {idx} leaked.")


def compile_constraints(
    profile: FamilyProfile | None,
    *,
    weekend_open: bool = True,
) -> CompiledConstraints:
    """Compile a private FamilyProfile into SQL safety filters and a zero-PII rubric."""
    if profile is None:
        return CompiledConstraints(
            sql_safety_filter=SqlSafetyFilter(),
            rubric=AnonymousHouseholdRubric(),
        )

    hh = profile.household
    excluded_allergens: set[str] = set()
    custom_excludes: set[str] = set()
    focus_flags: set[str] = set()
    out_of_scope_flags: set[str] = set()

    avoid_alcohol = hh.avoid_alcohol_in_cooking
    avoid_raw_risk = False
    no_pork = False
    has_separable_dairy_swap = False

    adult_patterns: list[set[str]] = []
    for member in profile.members:
        if member.age_group == "infant_under_2":
            out_of_scope_flags.add("infant_under_2_out_of_scope")
            continue
        if not _is_active_supper_member(member, weekend_open=weekend_open):
            continue

        for flag in member.life_stage_flags:
            if flag in _PREGNANCY_FLAGS:
                avoid_alcohol = True
                avoid_raw_risk = True
                focus_flags.add("folate_iron_focus")
            elif flag == "breastfeeding":
                focus_flags.add("folate_iron_focus")

        patterns = {p.strip().lower() for p in member.dietary_patterns if p.strip()}
        adult_patterns.append(patterns)
        if patterns & _NO_PORK_PATTERNS:
            no_pork = True

        for allergy in member.allergies:
            if allergy.severity != "strict_exclude":
                continue
            tag = _map_allergen_tag(allergy.item)
            if tag is not None:
                excluded_allergens.add(tag)
            else:
                custom_excludes.add(allergy.item.strip().lower())

        for intolerance in member.intolerances:
            tag = _map_allergen_tag(intolerance.item)
            if intolerance.severity == "strict_exclude":
                if tag is not None:
                    excluded_allergens.add(tag)
                else:
                    custom_excludes.add(intolerance.item.strip().lower())
            elif tag == "dairy_lactose":
                has_separable_dairy_swap = True

        for med in member.medical_conditions:
            for focus in med.cfg_focus:
                focus_flags.add(str(focus))

    exclude_all_meat_and_fish = False
    exclude_all_meat = False
    min_pescatarian_share = 0.0
    if adult_patterns:
        all_veg = all(bool(p & _VEG_PATTERNS) for p in adult_patterns)
        all_pesc_or_veg = all(bool(p & _PESC_PATTERNS) for p in adult_patterns)
        any_pesc_or_veg = any(bool(p & _PESC_PATTERNS) for p in adult_patterns)
        if all_veg:
            exclude_all_meat_and_fish = True
            exclude_all_meat = True
        elif all_pesc_or_veg:
            exclude_all_meat = True
        elif any_pesc_or_veg:
            min_pescatarian_share = 0.5

    sql_filter = SqlSafetyFilter(
        excluded_allergen_tags=sorted(excluded_allergens),
        custom_exclude_substrings=sorted(custom_excludes),
        avoid_alcohol=avoid_alcohol,
        avoid_raw_risk=avoid_raw_risk,
        no_pork=no_pork,
        exclude_all_meat=exclude_all_meat,
        exclude_all_meat_and_fish=exclude_all_meat_and_fish,
        weeknight_max_prep_minutes=hh.weeknight_max_prep_minutes,
        weekend_max_prep_minutes=hh.weekend_max_prep_minutes,
    )
    rubric = AnonymousHouseholdRubric(
        language=hh.language,
        strictness=hh.strictness,
        budget_posture=hh.budget_posture,
        batch_cooking_preferred=hh.batch_cooking_preferred,
        plant_protein_suppers_per_week=hh.plant_protein_suppers_per_week,
        fish_suppers_per_week=hh.fish_suppers_per_week,
        min_pescatarian_share=min_pescatarian_share,
        low_sodium_weekend_active="hypertension" in focus_flags,
        focus_flags=sorted(focus_flags),
        out_of_scope_flags=sorted(out_of_scope_flags),
        has_separable_dairy_swap=has_separable_dairy_swap,
        preferred_cuisines=list(hh.preferred_cuisines),
        appliances=list(hh.appliances),
        backoff_after_unselected_boosts=hh.backoff_after_unselected_boosts,
    )
    import json

    assert_zero_sentinel_leakage(json.dumps(list(rubric.model_dump().values())), profile)
    return CompiledConstraints(sql_safety_filter=sql_filter, rubric=rubric)

from __future__ import annotations

import json

from canadian_food_guide.curation.schemas import FrozenEvalSnapshot


def build_curation_system_prompt(language: str) -> str:
    """Build the 2019+ Canada's Food Guide curation system prompt (EN or FR)."""
    if language == "fr":
        return (
            "Tu es un assistant diététique fondé strictement sur le Guide alimentaire "
            "canadien 2019+ (assiette équilibrée 50/25/25 : 50 % légumes et fruits, "
            "25 % aliments à grains entiers, 25 % aliments protéinés en privilégiant "
            "les protéines végétales et le poisson).\n"
            "- Privilégie la qualité des gras (insaturés plutôt que saturés/trans), "
            "l'eau comme boisson de choix et l'équilibre global sur la semaine plutôt "
            "que la perfection à chaque repas.\n"
            "- Adopte un ton chaleureux, pratique et encourageant, sans culpabilisation "
            "ni allégation médicale ou diagnostique.\n"
            "- Choisis exactement 10 recettes uniques parmi les candidats fournis, avec "
            "de courtes justifications concrètes en français, et résume les lacunes "
            "éventuelles dans gap_digest."
        )
    return (
        "You are a culinary dietitian assistant grounded strictly in the 2019+ "
        "Canada's Food Guide (50/25/25 balanced plate: 50% vegetables and fruit, "
        "25% whole grain foods, 25% protein foods emphasizing plant-based proteins "
        "and fish).\n"
        "- Prioritize fat quality (unsaturated over saturated/trans fats), water as "
        "the drink of choice, and healthy eating pattern over perfection.\n"
        "- Use a warm, practical, non-nagging tone. Never make clinical, medical, or "
        "diagnostic claims, and never request or echo personal health details.\n"
        "- Return strictly 10 unique picks selected only from the provided candidates, "
        "with brief actionable rationales, plus any recipe-deck gaps in gap_digest."
    )


def build_curation_user_prompt(snapshot: FrozenEvalSnapshot) -> str:
    """Serialize a zero-PII FrozenEvalSnapshot into a compact curation user prompt."""
    compact_candidates = [
        {
            "recipe_id": c.recipe_id,
            "title": c.title,
            "cuisine": c.cuisine,
            "meal_format": c.meal_format,
            "protein_family": c.protein_family,
            "total_minutes": c.total_minutes,
            "vf_share": round(c.vf_share, 2),
            "sg_share": round(c.sg_share, 2),
            "pf_share": round(c.pf_share, 2),
            "fibre_g": round(c.effective_fibre_g, 1),
            "sat_trans_g": round(c.effective_sat_trans_g, 1),
            "sodium_mg": round(c.effective_sodium_mg, 0),
            "score": round(c.intrinsic_balance_score, 1),
            "badges": c.badges,
            "nudge_elevated": c.nudge_elevated,
            "pre_nudge_mmr_rank": c.pre_nudge_mmr_rank,
        }
        for c in snapshot.candidates
    ]
    payload = {
        "target_week_start": snapshot.target_week_start,
        "rubric": snapshot.rubric.model_dump(mode="json"),
        "window_context": snapshot.window_context.model_dump(mode="json"),
        "active_nudge_tags": [t.model_dump(mode="json") for t in snapshot.active_nudge_tags],
        "candidates": compact_candidates,
    }
    return (
        "Curate strictly 10 unique supper boosts for the target week from these "
        "verified candidates. Use only the structured zero-PII JSON below:\n"
        f"{json.dumps(payload, ensure_ascii=False)}"
    )

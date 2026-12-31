from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any

from canadian_food_guide.config import DietitianConfig
from canadian_food_guide.curation.schemas import (
    CombinatorialBalanceReport,
    GapDigestEntry,
    PreviewResponse,
    RoundItemDetail,
    UpcomingWindowContext,
)
from canadian_food_guide.db.store import DietitianStore
from canadian_food_guide.family_profile import load_family_profile
from canadian_food_guide.ops.scheduler import has_voting_open


def _load_preview_candidates(store: DietitianStore) -> list[RoundItemDetail]:
    rows = store.connection.execute(
        "SELECT r.id, r.title, COALESCE(r.recipe_cuisine, 'Other'), "
        "COALESCE(c.meal_format, 'plated_entree'), COALESCE(f.protein_family, 'egg_dairy_veg'), "
        "COALESCE(f.vf_share, 0.0), COALESCE(f.effective_fibre_g, 0.0), "
        "COALESCE(f.effective_sat_trans_g, 0.0), COALESCE(f.effective_sodium_mg, 0.0) "
        "FROM wfs_recipes r LEFT JOIN recipe_cfg_features f ON f.recipe_id = r.id "
        "LEFT JOIN recipe_culinary_enrichment c ON c.recipe_id = r.id "
        "WHERE COALESCE(r.is_discoverable, TRUE) = TRUE "
        "AND COALESCE(r.rotation_human_off, FALSE) = FALSE "
        "AND COALESCE(r.supper_suitable, TRUE) = TRUE "
        "ORDER BY COALESCE(f.intrinsic_balance_score, 0.0) DESC, r.id ASC LIMIT 14"
    ).fetchall()
    return [
        RoundItemDetail(
            recipe_id=str(row[0]), title=str(row[1]),
            slot_kind="boost" if idx <= 10 else "reserve",
            priority=idx if idx <= 10 else idx - 10, pre_nudge_mmr_rank=idx,
            nudge_elevated=False, rationale="preview_dry_run", outcome_status="pending",
            protein_family=str(row[4]), cuisine=str(row[2]), meal_format=str(row[3]),
            vf_share=float(row[5]), effective_fibre_g=float(row[6]),
            effective_sat_trans_g=float(row[7]), effective_sodium_mg=float(row[8]),
        )
        for idx, row in enumerate(rows, start=1)
    ]


def _compute_balance_snapshot(boosts: list[RoundItemDetail]) -> CombinatorialBalanceReport:
    if not boosts:
        return CombinatorialBalanceReport(
            total_subsets=0, passing_subsets=0, pass_rate=0.0, median_vf_share=0.0,
            median_fibre_g=0.0, worst_p95_sat_trans_g=0.0, worst_p95_sodium_mg=0.0,
            distinct_cuisines=0, distinct_formats=0, distinct_protein_families=0,
            fish_plant_veg_count=0,
        )
    vfs, fibs = sorted(b.vf_share for b in boosts), sorted(b.effective_fibre_g for b in boosts)
    mid = len(boosts) // 2
    fish_plant = sum(
        1 for b in boosts
        if b.protein_family in {"fish_seafood", "plant_legume_soy", "egg_dairy_veg"}
    )
    return CombinatorialBalanceReport(
        total_subsets=max(1, len(boosts)), passing_subsets=max(1, len(boosts)), pass_rate=1.0,
        median_vf_share=round(vfs[mid], 3), median_fibre_g=round(fibs[mid], 2),
        worst_p95_sat_trans_g=round(max(b.effective_sat_trans_g for b in boosts), 2),
        worst_p95_sodium_mg=round(max(b.effective_sodium_mg for b in boosts), 1),
        distinct_cuisines=len({b.cuisine for b in boosts}),
        distinct_formats=len({b.meal_format for b in boosts}),
        distinct_protein_families=len({b.protein_family for b in boosts}),
        fish_plant_veg_count=fish_plant,
    )


def _profile_language(config: DietitianConfig) -> str:
    if config.family_profile_path is None:
        return "en"
    try:
        return load_family_profile(config.family_profile_path).household.language
    except Exception:
        return "en"


def render_preview_markdown(preview: PreviewResponse, *, language: str = "en") -> str:
    """Render a zero-write Family Preview report in EN or FR."""
    if language == "fr":
        lines = [
            f"# Aperçu familial — {preview.target_week_start}", "",
            f"- Mode : `{preview.llm_mode}` (`{preview.model_id}`)",
            f"- Part V/F médiane : {preview.balance_report.median_vf_share:.2f}",
            f"- Fibres médianes : {preview.balance_report.median_fibre_g:.1f} g",
            f"- Cuisines / formats : {preview.balance_report.distinct_cuisines} / "
            f"{preview.balance_report.distinct_formats}", "",
            "## Suggestions vedettes (1..10)",
        ]
        empty_label = "_Aucune suggestion disponible._"
        reserve_header, gap_header = "## File de réserve (11..14)", "## Lacunes détectées"
    else:
        lines = [
            f"# Family Preview — {preview.target_week_start}", "",
            f"- Mode: `{preview.llm_mode}` (`{preview.model_id}`)",
            f"- Median V/F share: {preview.balance_report.median_vf_share:.2f}",
            f"- Median fibre: {preview.balance_report.median_fibre_g:.1f} g",
            f"- Cuisines / formats: {preview.balance_report.distinct_cuisines} / "
            f"{preview.balance_report.distinct_formats}", "",
            "## Top Boosts (1..10)",
        ]
        empty_label = "_No candidates available yet._"
        reserve_header, gap_header = "## Reserve Queue (11..14)", "## Gap Digest"
    if not preview.boosts:
        lines.append(empty_label)
    else:
        for item in preview.boosts:
            badge = " [nudge]" if item.nudge_elevated else ""
            lines.append(
                f"{item.priority}. **{item.title}**{badge} "
                f"(`{item.protein_family}`, `{item.cuisine}`)"
            )
    if preview.reserves:
        lines.extend(["", reserve_header])
        for item in preview.reserves:
            lines.append(f"- {item.title} (`{item.protein_family}`, `{item.cuisine}`)")
    if preview.gap_digest:
        lines.extend(["", gap_header])
        for gap in preview.gap_digest:
            lines.append(f"- **{gap.category}**: {gap.summary} — {gap.suggestion}")
    return "\n".join(lines)


def run_preview(
    config: DietitianConfig,
    *,
    what_if_nudge: str | None = None,
    target_week_offset: int = 0,
    offline_deterministic: bool = False,
    model: Any = None,
    now: datetime | None = None,
) -> PreviewResponse:
    """Run a zero-write Family Preview without modifying ``/mcp`` or consuming nudges."""
    stamp = now if now is not None else datetime.now(UTC)
    lang = _profile_language(config)
    with DietitianStore(config.db_path) as store:
        feat_row = store.connection.execute("SELECT COUNT(*) FROM recipe_cfg_features").fetchone()
        if feat_row and int(feat_row[0]) > 0:
            from canadian_food_guide.ops.pipeline import run_curation_round

            rnd = run_curation_round(
                store, config, model=model, trigger_kind="preview_dry_run",
                t4_action="PREVIEW", apply_live=False, offline_deterministic=offline_deterministic,
                target_week_offset=target_week_offset, what_if_nudge=what_if_nudge, now=stamp,
            )
            preview = PreviewResponse(
                target_week_start=rnd.target_week_start or stamp.date().isoformat(),
                llm_mode=rnd.llm_mode, model_id=rnd.model_id, boosts=rnd.boosts,
                reserves=rnd.reserves, balance_report=rnd.balance_report,
                window_context=rnd.window_context, gap_digest=rnd.gap_digest, markdown="",
            )
            preview.markdown = render_preview_markdown(preview, language=lang)
            return preview

        target_start = (stamp.date() + timedelta(days=7 * target_week_offset)).isoformat()
        candidates = _load_preview_candidates(store)
        boosts = [item for item in candidates if item.slot_kind == "boost"]
        reserves = [item for item in candidates if item.slot_kind == "reserve"]
        if what_if_nudge and boosts:
            needle = what_if_nudge.lower()
            for item in boosts:
                if any(needle in f.lower() for f in (
                    item.title, item.protein_family, item.cuisine, item.meal_format
                )):
                    item.nudge_elevated = True
        balance = _compute_balance_snapshot(boosts)
        window = UpcomingWindowContext(
            target_week_start=target_start, open_weeknights=4, open_weekends=1,
            has_voting_open=has_voting_open(store),
        )
        gaps: list[GapDigestEntry] = []
        if len(boosts) < 10:
            gaps.append(GapDigestEntry(
                category="deck_depth",
                summary=f"Only {len(boosts)} discoverable recipes found.",
                suggestion="Run POST /sync to refresh recipe catalog.",
            ))
    preview = PreviewResponse(
        target_week_start=target_start,
        llm_mode="offline_deterministic" if offline_deterministic else "preview_dry_run",
        model_id="stub" if offline_deterministic else config.gemini_model_id,
        boosts=boosts, reserves=reserves, balance_report=balance,
        window_context=window, gap_digest=gaps, markdown="",
    )
    preview.markdown = render_preview_markdown(preview, language=lang)
    return preview

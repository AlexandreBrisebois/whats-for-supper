from __future__ import annotations

from datetime import UTC, datetime

from strands_evals.types import EvaluationData

from canadian_food_guide.curation.constraints import compile_constraints
from canadian_food_guide.curation.evals import (
    Combinatorial210BalanceEvaluator,
    HistoricalCookedRecallEvaluator,
    SafetyInvarianceEvaluator,
    build_golden_eval_cases,
    export_eval_snapshots,
    run_eval_suite,
)
from canadian_food_guide.curation.schemas import (
    CandidateFeatureCard,
    CuratedPick,
    CurationOutput,
    FrozenEvalSnapshot,
    UpcomingWindowContext,
)
from canadian_food_guide.db.store import DietitianStore


def test_golden_eval_cases_and_suite_run_offline() -> None:
    cases = build_golden_eval_cases()
    assert len(cases) == 5
    for case in cases:
        assert case.kind == "golden"
        assert len(case.snapshot.candidates) >= 10

    report = run_eval_suite(cases)
    assert report["model_a"]["case_count"] == 5
    assert "overall_score" in report["model_a"]
    assert report["model_a"]["evaluators"]["safety_invariance"]["pass_rate"] == 1.0


def test_custom_evaluators_score_safety_balance_and_recall() -> None:
    case = build_golden_eval_cases()[0]
    safe_picks = [
        CuratedPick(recipe_id=c.recipe_id, rationale="balanced")
        for c in case.snapshot.candidates[:10]
        if "peanut" not in c.allergen_tags
    ][:10]
    output = CurationOutput(picks=safe_picks)
    eval_data = EvaluationData(
        name=case.case_id,
        input=case.snapshot,
        actual_output=output,
        metadata={"observed_outcomes": {safe_picks[0].recipe_id: "cooked"}},
    )

    safety = SafetyInvarianceEvaluator().evaluate(eval_data)
    assert safety[0].test_pass is True
    assert safety[0].score == 1.0

    balance = Combinatorial210BalanceEvaluator().evaluate(eval_data)
    assert 0.0 <= balance[0].score <= 1.0

    recall = HistoricalCookedRecallEvaluator().evaluate(eval_data)
    assert recall[0].test_pass is True
    assert recall[0].score == 1.0


def test_export_eval_snapshots_reads_frozen_rounds(tmp_path) -> None:
    compiled = compile_constraints(None)
    snapshot = FrozenEvalSnapshot(
        target_week_start="2027-01-04",
        rubric=compiled.rubric,
        window_context=UpcomingWindowContext(
            target_week_start="2027-01-04",
            open_weeknights=4,
            open_weekends=2,
        ),
        candidates=[CandidateFeatureCard(recipe_id="r1", title="Lentil Soup")],
    )
    now = datetime.now(UTC)
    with DietitianStore(tmp_path / "eval.duckdb") as store:
        store.connection.execute(
            """
            INSERT INTO suggestion_rounds (
                round_id, created_at, trigger_kind, t4_action, llm_mode,
                model_id, applied_to_mcp, target_week_start,
                window_context_json, gap_digest_json, guardrail_audit_json,
                balance_report_json, frozen_eval_snapshot_json
            ) VALUES (
                'round_1', ?, 'manual_run', 'refresh', 'offline_deterministic',
                'deterministic-mmr', FALSE, '2027-01-04',
                '{}', '[]', '{}', '{}', ?
            )
            """,
            [now, snapshot.model_dump_json()],
        )
        store.connection.execute(
            """
            INSERT INTO suggestion_round_items (
                round_id, recipe_id, slot_kind, priority, outcome_status
            ) VALUES ('round_1', 'r1', 'boost', 1, 'cooked')
            """
        )
        exported = export_eval_snapshots(store, limit=10)
        assert len(exported.items) == 1
        assert exported.items[0].case_id == "round_1"
        assert exported.items[0].observed_outcomes == {"r1": "cooked"}

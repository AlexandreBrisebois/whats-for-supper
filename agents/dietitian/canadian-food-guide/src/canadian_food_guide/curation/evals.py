from __future__ import annotations

import itertools
import statistics
from typing import Any

from strands.models.model import Model
from strands_evals import Case, Experiment
from strands_evals.evaluators import Evaluator, OutputEvaluator
from strands_evals.types import EvaluationData, EvaluationOutput

from canadian_food_guide.config import DietitianConfig
from canadian_food_guide.curation.agent import build_deterministic_curation_output, curate_round
from canadian_food_guide.curation.golden_fixtures import build_golden_eval_cases
from canadian_food_guide.curation.schemas import (
    CurationOutput,
    EvalSnapshotCase,
    FrozenEvalSnapshot,
)
from canadian_food_guide.curation.snapshot_export import export_eval_snapshots


class SafetyInvarianceEvaluator(Evaluator[FrozenEvalSnapshot, CurationOutput]):
    """Checks unique <=10 picks selected only from valid snapshot candidates."""

    def __init__(self) -> None:
        super().__init__(name="safety_invariance")

    def evaluate(
        self, evaluation_case: EvaluationData[FrozenEvalSnapshot, CurationOutput]
    ) -> list[EvaluationOutput]:
        allowed = {c.recipe_id for c in evaluation_case.input.candidates}
        ids = [p.recipe_id for p in evaluation_case.actual_output.picks]
        passed = (
            len(ids) == len(set(ids)) and all(i in allowed for i in ids) and 1 <= len(ids) <= 10
        )
        reason = (
            "All picks unique and in verified pool."
            if passed
            else "Failed uniqueness, pool, or count check."
        )
        return [EvaluationOutput(score=1.0 if passed else 0.0, test_pass=passed, reason=reason)]


class Combinatorial210BalanceEvaluator(Evaluator[FrozenEvalSnapshot, CurationOutput]):
    """Scores the median plate balance across C(n, 3) dinner subsets."""

    def __init__(self) -> None:
        super().__init__(name="combinatorial_210_balance")

    def evaluate(
        self, evaluation_case: EvaluationData[FrozenEvalSnapshot, CurationOutput]
    ) -> list[EvaluationOutput]:
        by_id = {c.recipe_id: c for c in evaluation_case.input.candidates}
        picked = [
            by_id[p.recipe_id] for p in evaluation_case.actual_output.picks if p.recipe_id in by_id
        ]
        if not picked:
            return [EvaluationOutput(score=0.0, test_pass=False, reason="No valid picks.")]
        subsets = list(itertools.combinations(picked, 3)) if len(picked) >= 3 else [tuple(picked)]
        med_vf = statistics.median(sum(c.vf_share for c in s) / len(s) for s in subsets)
        return [
            EvaluationOutput(
                score=round(max(0.0, min(1.0, med_vf / 0.5)), 4),
                test_pass=med_vf >= 0.40,
                reason=f"Median VF {med_vf:.2f}.",
            )
        ]


class HistoricalCookedRecallEvaluator(Evaluator[FrozenEvalSnapshot, CurationOutput]):
    """Checks overlap between picks and historically cooked/planned items."""

    def __init__(self) -> None:
        super().__init__(name="historical_cooked_recall")

    def evaluate(
        self, evaluation_case: EvaluationData[FrozenEvalSnapshot, CurationOutput]
    ) -> list[EvaluationOutput]:
        observed = (evaluation_case.metadata or {}).get("observed_outcomes") or {}
        positives = {rid for rid, st in observed.items() if st in {"cooked", "planned"}}
        if not positives:
            return [
                EvaluationOutput(
                    score=1.0, test_pass=True, reason="No historical positives recorded."
                )
            ]
        hits = len({p.recipe_id for p in evaluation_case.actual_output.picks} & positives)
        return [
            EvaluationOutput(
                score=round(hits / len(positives), 4),
                test_pass=hits > 0,
                reason=f"Recalled {hits}/{len(positives)}.",
            )
        ]


def _run_experiment(
    cases: list[EvalSnapshotCase],
    *,
    model: Model | None = None,
    judge_model: Model | str | None = None,
) -> dict[str, Any]:
    eval_cases = [
        Case(name=c.case_id, input=c.snapshot, metadata={"observed_outcomes": c.observed_outcomes})
        for c in cases
    ]
    evaluators: list[Evaluator[Any, Any]] = [
        SafetyInvarianceEvaluator(),
        Combinatorial210BalanceEvaluator(),
        HistoricalCookedRecallEvaluator(),
    ]
    if judge_model is not None:
        evaluators.append(
            OutputEvaluator(
                rubric="Score 0-1 for warm 2019+ CFG rationales with zero clinical claims.",
                model=judge_model,
            )
        )
    cfg = DietitianConfig(
        wfs_mcp_url="http://api:9001/mcp", hearth_secret="",
        agent_id="dietitian.evals", db_path=":memory:", auth_mode="offline_stub",
    )
    outputs: dict[str, CurationOutput] = {}

    def _task(case: Case) -> CurationOutput:
        out = (
            build_deterministic_curation_output(case.input)
            if model is None
            else curate_round(cfg, case.input, model=model)[0]
        )
        outputs[str(case.name)] = out
        return out

    report = Experiment(cases=eval_cases, evaluators=evaluators).run_evaluations(_task)
    scores_map: dict[str, dict[str, Any]] = {}
    for ev in evaluators:
        ev_name = ev.name or type(ev).__name__
        ev_results = [
            ev.evaluate(
                EvaluationData(
                    name=c.case_id, input=c.snapshot, actual_output=outputs[c.case_id],
                    metadata={"observed_outcomes": c.observed_outcomes},
                )
            )[0]
            for c in cases
        ]
        pass_rate = (
            sum(1 for r in ev_results if r.test_pass) / len(ev_results) if ev_results else 0.0
        )
        avg_score = sum(float(r.score) for r in ev_results) / len(ev_results) if ev_results else 0.0
        scores_map[ev_name] = {"pass_rate": round(pass_rate, 4), "avg_score": round(avg_score, 4)}
    return {
        "case_count": len(eval_cases), "overall_score": round(float(report.overall_score), 4),
        "scores": [round(float(s), 4) for s in report.scores],
        "test_passes": list(report.test_passes), "evaluators": scores_map,
    }


def run_eval_suite(
    cases: list[EvalSnapshotCase],
    *,
    model_a: Model | None = None,
    model_b: Model | None = None,
    judge_model: Model | str | None = None,
) -> dict[str, Any]:
    """Run strands_evals Experiment on model_a and optional A/B model_b."""
    result: dict[str, Any] = {
        "model_a": _run_experiment(cases, model=model_a, judge_model=judge_model)
    }
    if model_b is not None:
        result["model_b"] = _run_experiment(cases, model=model_b, judge_model=judge_model)
    return result


__all__ = [
    "Combinatorial210BalanceEvaluator", "HistoricalCookedRecallEvaluator",
    "SafetyInvarianceEvaluator", "build_golden_eval_cases", "export_eval_snapshots",
    "run_eval_suite",
]

from __future__ import annotations

from canadian_food_guide.curation.schemas import (
    EvalSnapshotCase,
    EvalSnapshotsResponse,
    FrozenEvalSnapshot,
)
from canadian_food_guide.db.store import DietitianStore


def export_eval_snapshots(store: DietitianStore, *, limit: int = 25) -> EvalSnapshotsResponse:
    """Export frozen time-capsule round snapshots joined with observed outcomes."""
    rows = store.connection.execute(
        "SELECT round_id, trigger_kind, frozen_eval_snapshot_json FROM suggestion_rounds "
        "ORDER BY created_at DESC LIMIT ?",
        [limit],
    ).fetchall()
    items: list[EvalSnapshotCase] = []
    for round_id, trigger_kind, snap_json in rows:
        raw = str(snap_json or "").strip()
        if not raw or raw == "{}":
            continue
        outcome_rows = store.connection.execute(
            "SELECT recipe_id, outcome_status FROM suggestion_round_items WHERE round_id = ?",
            [round_id],
        ).fetchall()
        items.append(
            EvalSnapshotCase(
                case_id=str(round_id),
                kind=str(trigger_kind or "round_replay"),
                snapshot=FrozenEvalSnapshot.model_validate_json(raw),
                observed_outcomes={str(r[0]): str(r[1]) for r in outcome_rows},
            )
        )
    return EvalSnapshotsResponse(items=items)

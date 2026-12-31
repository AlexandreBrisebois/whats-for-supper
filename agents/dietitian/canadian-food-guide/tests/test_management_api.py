from __future__ import annotations

import json
from datetime import UTC, datetime
from pathlib import Path

from fastapi.testclient import TestClient

from canadian_food_guide.api.app import create_app
from canadian_food_guide.config import DietitianConfig
from canadian_food_guide.db.store import DietitianStore


def _make_config(tmp_path: Path, *, mgmt_token: str = "test-mgmt-token") -> DietitianConfig:
    return DietitianConfig(
        wfs_mcp_url="http://localhost:9001/mcp",
        hearth_secret="test-hearth",
        agent_id="dietitian.canadian-food-guide",
        db_path=tmp_path / "dietitian.duckdb",
        mgmt_token=mgmt_token,
        auth_mode="offline_stub",
        root_path="",
    )


def _auth(token: str = "test-mgmt-token") -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def _seed_recipe_and_round(db_path: Path) -> None:
    now = datetime.now(UTC)
    with DietitianStore(db_path) as store:
        conn = store.connection
        conn.execute(
            """
            INSERT INTO wfs_recipes (
                id, title, recipe_cuisine, servings, total_minutes,
                rating, schema_org_json, content_hash, synced_at
            ) VALUES ('r1', 'Lentil Soup', 'Mediterranean', 4.0, 30, 5, '{}', 'h1', ?)
            """,
            [now],
        )
        conn.execute(
            """
            INSERT INTO recipe_cfg_features (
                recipe_id, content_hash, protein_family, self_balance_tier,
                intrinsic_balance_score, vf_share, sg_share, pf_share,
                cnf_coverage, effective_protein_g, effective_fibre_g,
                effective_sat_trans_g, effective_sodium_mg, fop_sodium_pass,
                fop_sat_fat_pass, enriched_at
            ) VALUES (
                'r1', 'h1', 'plant_legume', 'self_balanced', 0.9, 0.5, 0.25, 0.25,
                1.0, 18.0, 9.0, 1.5, 320.0, TRUE, TRUE, ?
            )
            """,
            [now],
        )
        conn.execute(
            """
            INSERT INTO recipe_culinary_enrichment (recipe_id, meal_format)
            VALUES ('r1', 'soup_stew_chili')
            """
        )
        conn.execute(
            """
            INSERT INTO recipe_backoff (
                recipe_id, times_boosted_without_selection, cooldown_until, updated_at
            ) VALUES ('r1', 3, ?, ?)
            """,
            [now, now],
        )
        window_ctx = {
            "target_week_start": "2026-04-20",
            "open_weeknights": 4,
            "open_weekends": 1,
            "non_cooking_counts": {},
            "committed_custom_proteins": [],
            "open_before_mystery": 0,
            "max_consecutive_non_cook": 0,
            "policy_prep_cap_100pct_weeknight": False,
            "policy_weekend_guest_active": True,
            "policy_leftover_batch_bonus": False,
            "policy_avoid_huge_batch_waste": False,
            "has_voting_open": False,
            "protected_upcoming_recipe_ids": [],
            "recent_cooked_cooldown_ids": [],
            "recent_4wk_protein_counts": {},
            "multi_dish_rollups": [],
        }
        balance = {
            "total_subsets": 210,
            "passing_subsets": 180,
            "pass_rate": 0.857,
            "median_vf_share": 0.5,
            "median_fibre_g": 9.0,
            "worst_p95_sat_trans_g": 2.0,
            "worst_p95_sodium_mg": 400.0,
            "distinct_cuisines": 5,
            "distinct_formats": 4,
            "distinct_protein_families": 4,
            "fish_plant_veg_count": 6,
        }
        snapshot = {
            "target_week_start": "2026-04-20",
            "rubric": {},
            "window_context": window_ctx,
            "active_nudge_tags": [],
            "candidates": [],
        }
        conn.execute(
            """
            INSERT INTO suggestion_rounds (
                round_id, created_at, trigger_kind, t4_action, llm_mode, model_id,
                applied_to_mcp, target_week_start, plan_state_fingerprint,
                window_context_json, gap_digest_json, guardrail_audit_json,
                balance_report_json, frozen_eval_snapshot_json
            ) VALUES (
                'rnd-1', ?, 'manual', 'FULL_REFRESH', 'offline_deterministic', 'stub',
                FALSE, '2026-04-20', 'fp-1', ?, '[]', '{}', ?, ?
            )
            """,
            [now, json.dumps(window_ctx), json.dumps(balance), json.dumps(snapshot)],
        )
        conn.execute(
            """
            INSERT INTO suggestion_round_items (
                round_id, recipe_id, slot_kind, priority, pre_nudge_mmr_rank,
                nudge_elevated, rationale, outcome_status
            ) VALUES ('rnd-1', 'r1', 'boost', 1, 2, FALSE, 'High fibre', 'cooked')
            """
        )


def test_healthz_open_and_auth_enforced(tmp_path: Path) -> None:
    client = TestClient(create_app(_make_config(tmp_path)))

    res = client.get("/healthz")
    assert res.status_code == 200
    assert res.json() == {"ok": True}

    assert client.get("/status").status_code == 401
    assert client.get("/status", headers=_auth("wrong")).status_code == 401
    ok_status = client.get("/status", headers=_auth())
    assert ok_status.status_code == 200
    assert ok_status.json()["agent_id"] == "dietitian.canadian-food-guide"


def test_blank_mgmt_token_returns_503(tmp_path: Path) -> None:
    client = TestClient(create_app(_make_config(tmp_path, mgmt_token="")))
    assert client.get("/healthz").status_code == 200
    assert client.get("/status").status_code == 503


def test_docs_honors_x_forwarded_prefix(tmp_path: Path) -> None:
    client = TestClient(create_app(_make_config(tmp_path)))

    direct = client.get("/docs")
    assert direct.status_code == 200
    assert "/openapi.json" in direct.text

    proxied = client.get(
        "/docs", headers={"X-Forwarded-Prefix": "/agents/dietitian/canadian-food-guide"}
    )
    assert proxied.status_code == 200
    assert "/agents/dietitian/canadian-food-guide/openapi.json" in proxied.text


def test_settings_and_nudges_lifecycle(tmp_path: Path) -> None:
    client = TestClient(create_app(_make_config(tmp_path)))

    patched = client.patch("/settings", headers=_auth(), json={"paused": True, "apply_live": False})
    assert patched.status_code == 200
    assert patched.json() == {"apply_live": False, "paused": True}

    created = client.post(
        "/nudges",
        headers=_auth(),
        json={"note": "quick sheet pan salmon", "scope": "next_round", "max_slots": 2},
    )
    assert created.status_code == 201
    nudge = created.json()
    assert nudge["status"] == "queued"
    assert nudge["max_slots"] == 2

    listed = client.get("/nudges?status=queued", headers=_auth())
    assert listed.status_code == 200
    assert len(listed.json()["items"]) == 1

    cancelled = client.delete(f"/nudges/{nudge['nudge_id']}", headers=_auth())
    assert cancelled.status_code == 200
    assert cancelled.json()["status"] == "cancelled"


def test_rounds_analytics_enrichment_backoff_and_evals(tmp_path: Path) -> None:
    cfg = _make_config(tmp_path)
    _seed_recipe_and_round(cfg.db_path)
    client = TestClient(create_app(cfg))

    rounds = client.get("/rounds", headers=_auth())
    assert rounds.status_code == 200
    assert rounds.json()["total"] == 1
    assert rounds.json()["items"][0]["cooked_count"] == 1

    detail = client.get("/rounds/rnd-1", headers=_auth())
    assert detail.status_code == 200
    assert detail.json()["boosts"][0]["recipe_id"] == "r1"
    assert client.get("/rounds/missing", headers=_auth()).status_code == 404

    impact = client.get("/analytics/impact?weeks=12", headers=_auth())
    assert impact.status_code == 200
    assert impact.json()["autonomous"]["cooked"] == 1

    enrich = client.get("/recipes/r1/enrichment", headers=_auth())
    assert enrich.status_code == 200
    assert enrich.json()["times_boosted_without_selection"] == 3

    reset = client.post("/recipes/r1/reset-backoff", headers=_auth())
    assert reset.status_code == 200
    assert reset.json() == {
        "recipe_id": "r1",
        "times_boosted_without_selection": 0,
        "cooldown_until": None,
    }

    snaps = client.get("/evals/snapshots?limit=10", headers=_auth())
    assert snaps.status_code == 200
    assert len(snaps.json()["items"]) == 1


def test_preview_is_zero_write_and_trigger_respects_lock(tmp_path: Path) -> None:
    cfg = _make_config(tmp_path)
    _seed_recipe_and_round(cfg.db_path)
    client = TestClient(create_app(cfg))

    client.post(
        "/nudges",
        headers=_auth(),
        json={"note": "cozy lentil stew", "scope": "next_round", "max_slots": 2},
    )
    preview = client.post(
        "/runs/preview",
        headers=_auth(),
        json={"what_if_nudge": "salmon", "offline_deterministic": True},
    )
    assert preview.status_code == 200
    assert "markdown" in preview.json()
    assert len(client.get("/nudges?status=queued", headers=_auth()).json()["items"]) == 1

    triggered = client.post(
        "/runs/trigger",
        headers=_auth(),
        json={"mode": "tick", "offline_deterministic": True},
    )
    assert triggered.status_code == 200
    assert triggered.json()["t4_action"] in {
        "NO_OP",
        "FULL_REFRESH",
        "VOTING_OPEN_FREEZE",
        "PAUSED",
    }

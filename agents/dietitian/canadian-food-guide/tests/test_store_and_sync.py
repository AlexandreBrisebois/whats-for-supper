from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest

from canadian_food_guide.config import DEFAULT_CNF_DIR, DietitianConfig
from canadian_food_guide.db.cnf_loader import CNF_TABLES, init_cnf
from canadian_food_guide.db.store import META_CNF_INIT, DietitianStore
from canadian_food_guide.mcp_client import (
    McpProbeError,
    build_mcp_headers,
    build_wfs_mcp_client,
    call_mcp_json,
    get_recipes_batched,
    remove_suggestions,
    set_suggestions,
)
from canadian_food_guide.sync.wfs_sync import META_FINGERPRINT, META_WATERMARK, sync_wfs_state


class _FakeWfsClient:
    def __init__(self, handler_map: dict[str, Any]) -> None:
        self._handlers = handler_map
        self.calls: list[tuple[str, dict[str, Any]]] = []

    def __enter__(self) -> _FakeWfsClient:
        return self

    def __exit__(self, exc_type: Any, exc: Any, tb: Any) -> None:
        return None

    def call_tool_sync(self, tool_use_id: str, name: str, arguments: dict[str, Any]) -> Any:
        self.calls.append((name, arguments))
        handler = self._handlers[name]
        return handler(arguments) if callable(handler) else handler


def test_init_cnf_materializes_all_9_csvs_and_is_idempotent(tmp_path: Path) -> None:
    with DietitianStore(tmp_path / "dietitian.duckdb") as store:
        counts = init_cnf(store, DEFAULT_CNF_DIR)
        assert len(counts) == len(CNF_TABLES) == 9
        for _, table_name, _ in CNF_TABLES:
            assert counts[table_name] > 0
        first_stamp = store.get_meta(META_CNF_INIT)
        assert first_stamp is not None
        assert store.is_cnf_initialized()

        # Second call skips idempotently and preserves timestamp.
        counts_again = init_cnf(store, DEFAULT_CNF_DIR)
        assert counts_again == counts
        assert store.get_meta(META_CNF_INIT) == first_stamp

        # force=True reloads.
        counts_forced = init_cnf(store, DEFAULT_CNF_DIR, force=True)
        assert counts_forced == counts


def test_init_cnf_missing_csv_raises(tmp_path: Path) -> None:
    empty_dir = tmp_path / "empty_cnf"
    empty_dir.mkdir()
    with DietitianStore(tmp_path / "missing.duckdb") as store:
        with pytest.raises(FileNotFoundError):
            init_cnf(store, empty_dir)


def test_mcp_headers_and_ssl_cert_wiring(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    cfg_box = DietitianConfig.from_env(
        {
            "WFS_MCP_URL": "https://api.example.com/mcp",
            "DIETITIAN_AUTH_MODE": "box_egress",
            "WFS_AGENT_ID": "dietitian.canadian-food-guide",
            "DIETITIAN_DB_PATH": str(tmp_path / "d.duckdb"),
        }
    )
    assert build_mcp_headers(cfg_box) == {"X-Agent-Id": "dietitian.canadian-food-guide"}

    cfg_direct = DietitianConfig.from_env(
        {
            "WFS_MCP_URL": "http://api:9001/mcp",
            "DIETITIAN_AUTH_MODE": "direct_env",
            "HEARTH_SECRET": "sec-123",
            "DIETITIAN_DB_PATH": str(tmp_path / "d.duckdb"),
        }
    )
    assert build_mcp_headers(cfg_direct) == {
        "X-Agent-Id": "dietitian.canadian-food-guide",
        "X-Hearth-Secret": "sec-123",
    }

    captured: dict[str, Any] = {}

    class _Cap:
        def __init__(self, transport_callable=None, *, url=None, headers=None):
            captured["transport_callable"] = transport_callable
            captured["url"] = url
            captured["headers"] = headers

    monkeypatch.setattr("canadian_food_guide.mcp_client.MCPClient", _Cap)
    cert = tmp_path / "ca.pem"
    cert.write_text("dummy")
    cfg_ssl = DietitianConfig.from_env(
        {
            "WFS_MCP_URL": "https://api.example.com/mcp",
            "DIETITIAN_AUTH_MODE": "box_egress",
            "SSL_CERT_FILE": str(cert),
            "DIETITIAN_DB_PATH": str(tmp_path / "d.duckdb"),
        }
    )
    build_wfs_mcp_client(cfg_ssl)
    assert callable(captured["transport_callable"])


def test_call_mcp_json_formats_and_errors() -> None:
    c_struct = _FakeWfsClient({"t": {"structuredContent": {"ok": 1}}})
    assert call_mcp_json(c_struct, "t") == {"ok": 1}

    c_text = _FakeWfsClient({"t": {"content": [{"text": json.dumps({"ok": 2})}]}})
    assert call_mcp_json(c_text, "t") == {"ok": 2}

    c_err = _FakeWfsClient({"t": {"isError": True, "content": [{"text": "boom"}]}})
    with pytest.raises(McpProbeError) as exc:
        call_mcp_json(c_err, "t")
    assert exc.value.kind == "tool_error"

    c_write = _FakeWfsClient(
        {
            "set_suggestions": {"ok": True},
            "remove_suggestions": {"removed": 1},
        }
    )
    assert set_suggestions(c_write, [{"recipeId": "r1", "priority": 1}]) == {"ok": True}
    assert remove_suggestions(c_write, ["r1"]) == {"removed": 1}


def test_get_recipes_batched_chunks_at_50() -> None:
    ids = [f"r-{i}" for i in range(120)]
    client = _FakeWfsClient(
        {"get_recipes": lambda args: {"recipes": [{"id": rid} for rid in args["recipeIds"]]}}
    )
    out = get_recipes_batched(client, ids, batch_size=50)
    assert len(out) == 120
    assert [len(args["recipeIds"]) for _, args in client.calls] == [50, 50, 20]

    with pytest.raises(ValueError):
        get_recipes_batched(client, ids, batch_size=51)


def test_get_recipes_batched_defaults_to_10_and_bisects_on_oversized_batch() -> None:
    ids = [f"r-{i}" for i in range(12)]

    def _handler(args: dict[str, Any]) -> dict[str, Any]:
        if len(args["recipeIds"]) > 3:
            return {"isError": True, "content": [{"text": "exceeded 1048576 byte limit"}]}
        return {"recipes": [{"id": rid} for rid in args["recipeIds"]]}

    client = _FakeWfsClient({"get_recipes": _handler})
    out = get_recipes_batched(client, ids)
    assert [r["id"] for r in out] == ids
    assert client.calls[0][1]["recipeIds"] == ids[:10]
    assert all(len(r) > 0 for r in out)


def _sample_recipe(rid: str, updated_at: str) -> dict[str, Any]:
    return {
        "id": rid,
        "updatedAt": updated_at,
        "rating": 4,
        "lastCookedDate": "2026-12-10",
        "schemaOrg": {
            "name": f"Recipe {rid}",
            "inLanguage": "en",
            "recipeCuisine": "Mediterranean",
            "recipeCategory": "Supper",
            "recipeYield": "4 servings",
            "totalTime": "PT1H15M",
            "suitableForDiet": ["https://schema.org/VegetarianDiet"],
            "nutrition": {
                "calories": "450 kcal",
                "proteinContent": "22 g",
                "fiberContent": "9 g",
                "saturatedFatContent": "4 g",
                "sodiumContent": "520 mg",
                "sugarContent": "6 g",
            },
            "supply": [
                {"name": "lentils", "requiredQuantity": 200, "unitCode": "g"},
                "olive oil",
            ],
        },
    }


def test_sync_wfs_state_full_and_incremental_cascade(tmp_path: Path) -> None:
    enriched_called: list[bool] = []
    full_client = _FakeWfsClient(
        {
            "list_recipe_manifest": {
                "entries": [
                    {"id": "r1", "updatedAt": "2026-12-01T10:00:00Z"},
                    {"id": "r2", "updatedAt": "2026-12-02T10:00:00Z"},
                ]
            },
            "get_recipes": lambda args: {
                "recipes": [
                    _sample_recipe(rid, "2026-12-02T10:00:00Z") for rid in args["recipeIds"]
                ]
            },
            "get_meal_plans": {
                "weeks": [
                    {
                        "weekStartDate": "2026-12-28",
                        "weekOffset": 0,
                        "status": "Draft",
                        "days": [
                            {
                                "date": "2026-12-28",
                                "status": "Planned",
                                "dishes": [
                                    {"recipeId": "r1", "role": "main"},
                                    {"recipeId": "r2", "role": "side"},
                                ],
                            }
                        ],
                    }
                ]
            },
            "get_historical_interest": {
                "items": [{"recipeId": "r1", "interestCount": 3, "isCurrentMatch": True}]
            },
            "list_my_suggestions": {
                "items": [{"recipeId": "r1", "intent": "boost", "priority": 1}]
            },
        }
    )

    with DietitianStore(tmp_path / "sync.duckdb") as store:
        summary, _ = sync_wfs_state(
            store, full_client, full=True, enrich_fn=lambda _s: enriched_called.append(True)
        )
        assert summary.mode == "full"
        assert summary.fetched_recipes == 2
        assert summary.dishes_synced == 2
        assert summary.active_suggestions_count == 1
        assert enriched_called == [True]
        assert store.get_meta(META_WATERMARK) == "2026-12-02T10:00:00Z"
        fp1 = store.get_meta(META_FINGERPRINT)
        assert fp1 == summary.plan_state_fingerprint

        row = store.connection.execute(
            "SELECT servings, total_minutes, is_vegetarian_tag, card_fibre_g "
            "FROM wfs_recipes WHERE id = 'r1'"
        ).fetchone()
        assert row == (4.0, 75, True, 9.0)
        assert (
            store.connection.execute(
                "SELECT COUNT(*) FROM wfs_recipe_supplies WHERE recipe_id = 'r1'"
            ).fetchone()[0]
            == 2
        )

        # Seed enrichment row for r2 to verify cascade delete.
        store.connection.execute(
            "INSERT INTO recipe_cfg_features "
            "(recipe_id, content_hash, protein_family, self_balance_tier, enriched_at) "
            "VALUES ('r2', 'h', 'plant', 'balanced', CURRENT_TIMESTAMP)"
        )

        inc_client = _FakeWfsClient(
            {
                "list_recipe_manifest": {
                    "entries": [{"id": "r2", "updatedAt": "2026-12-03T10:00:00Z", "deleted": True}]
                },
                "get_meal_plans": full_client._handlers["get_meal_plans"],
                "get_historical_interest": full_client._handlers["get_historical_interest"],
                "list_my_suggestions": full_client._handlers["list_my_suggestions"],
            }
        )
        inc_summary, _ = sync_wfs_state(store, inc_client, full=False)
        assert inc_summary.mode == "incremental"
        assert inc_summary.deleted_recipes == 1
        assert inc_summary.fetched_recipes == 0
        assert inc_client.calls[0] == (
            "list_recipe_manifest",
            {"updatedSince": "2026-12-02T10:00:00Z"},
        )
        assert (
            store.connection.execute("SELECT COUNT(*) FROM wfs_recipes WHERE id = 'r2'").fetchone()[
                0
            ]
            == 0
        )
        assert (
            store.connection.execute(
                "SELECT COUNT(*) FROM recipe_cfg_features WHERE recipe_id = 'r2'"
            ).fetchone()[0]
            == 0
        )
        assert inc_summary.plan_state_fingerprint == fp1

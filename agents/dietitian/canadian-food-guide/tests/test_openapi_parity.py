from __future__ import annotations

from pathlib import Path

import yaml

from canadian_food_guide.api.app import create_app
from canadian_food_guide.config import DietitianConfig

HTTP_METHODS = {"get", "post", "put", "patch", "delete"}


def _load_spec() -> dict:
    spec_path = Path(__file__).resolve().parents[1] / "openapi.yaml"
    return yaml.safe_load(spec_path.read_text(encoding="utf-8"))


def _config(tmp_path: Path) -> DietitianConfig:
    return DietitianConfig(
        wfs_mcp_url="http://localhost:9001/mcp",
        hearth_secret="test-secret",
        agent_id="dietitian.canadian-food-guide",
        db_path=tmp_path / "dietitian.duckdb",
        mgmt_token="mgmt-secret",
        auth_mode="offline_stub",
    )


def test_openapi_yaml_is_served_unversioned(tmp_path: Path) -> None:
    spec = _load_spec()
    app = create_app(_config(tmp_path))

    assert app.openapi() == spec
    for path in spec["paths"]:
        assert not path.startswith("/v1"), f"Unexpected versioned path: {path}"


def _collect_app_ops(routes: list) -> set[tuple[str, str]]:
    from fastapi.openapi.utils import get_openapi

    generated = get_openapi(title="check", version="0.0.0", routes=routes)
    ops: set[tuple[str, str]] = set()
    for path, path_item in generated.get("paths", {}).items():
        for method in path_item:
            lowered = method.lower()
            if lowered in HTTP_METHODS:
                ops.add((lowered, path))
    return ops


def test_fastapi_routes_match_openapi_contract(tmp_path: Path) -> None:
    spec = _load_spec()
    app = create_app(_config(tmp_path))

    app_ops = _collect_app_ops(app.routes)

    spec_ops: set[tuple[str, str]] = set()
    for path, path_item in spec["paths"].items():
        for method in path_item:
            lowered = method.lower()
            if lowered in HTTP_METHODS:
                spec_ops.add((lowered, path))

    assert app_ops == spec_ops


def test_post_nudges_returns_201_per_contract() -> None:
    spec = _load_spec()
    assert "201" in spec["paths"]["/nudges"]["post"]["responses"]
    assert "200" in spec["paths"]["/healthz"]["get"]["responses"]
    assert spec["paths"]["/healthz"]["get"].get("security") == []

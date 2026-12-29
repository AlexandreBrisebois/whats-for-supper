from __future__ import annotations

import json
from pathlib import Path

import httpx
import pytest
from strands import Agent

from canadian_food_guide import (
    DEFAULT_AGENT_ID,
    ConfigError,
    DietitianConfig,
    DietitianStore,
    McpProbeError,
    StubOfflineModel,
    build_dietitian_agent,
    build_mcp_headers,
    build_wfs_mcp_client,
    cli,
    probe_mcp_tools,
)


class _FakeMcpTool:
    def __init__(self, tool_name: str) -> None:
        self.tool_name = tool_name


class _FakeMcpClient:
    def __init__(
        self,
        *,
        tools: list[str] | None = None,
        error: Exception | None = None,
    ) -> None:
        self._tools = tools or []
        self._error = error
        self.called_methods: list[str] = []

    def __enter__(self) -> _FakeMcpClient:
        self.called_methods.append("enter")
        return self

    def __exit__(self, exc_type, exc, tb) -> None:
        self.called_methods.append("exit")

    def list_tools_sync(self) -> list[_FakeMcpTool]:
        self.called_methods.append("list_tools_sync")
        if self._error is not None:
            raise self._error
        return [_FakeMcpTool(name) for name in self._tools]

    def call_tool_sync(self, *args, **kwargs):
        self.called_methods.append("call_tool_sync")
        raise AssertionError("Mutating or arbitrary tool calls are forbidden in hello mode")


def _http_status_error(status_code: int, message: str = "error") -> httpx.HTTPStatusError:
    request = httpx.Request("POST", "http://api:9001/mcp")
    response = httpx.Response(status_code, request=request, text=message)
    return httpx.HTTPStatusError(message, request=request, response=response)


def test_config_defaults_and_offline_optional_secret(tmp_path: Path) -> None:
    db_path = tmp_path / "dietitian.duckdb"
    env = {
        "WFS_MCP_URL": "http://api:9001/mcp",
        "DIETITIAN_DB_PATH": str(db_path),
    }

    config = DietitianConfig.from_env(env, require_secret=False)

    assert config.agent_id == DEFAULT_AGENT_ID == "dietitian.canadian-food-guide"
    assert config.wfs_mcp_url == "http://api:9001/mcp"
    assert config.hearth_secret == ""
    assert config.db_path == db_path


def test_config_require_secret_fails_fast_without_leaking() -> None:
    env = {
        "WFS_MCP_URL": "http://api:9001/mcp",
        "HEARTH_SECRET": "   ",
    }

    with pytest.raises(ConfigError) as exc_info:
        DietitianConfig.from_env(env, require_secret=True)

    assert "HEARTH_SECRET" in str(exc_info.value)


@pytest.mark.parametrize(
    "bad_url",
    [
        "",
        "not-a-url",
        "ftp://api:9001/mcp",
        "http:///missing-host/mcp",
    ],
)
def test_config_rejects_malformed_mcp_url_and_redacts_secret(bad_url: str) -> None:
    secret = "super-sensitive-hearth-token-123"
    env = {
        "WFS_MCP_URL": bad_url,
        "HEARTH_SECRET": secret,
    }

    with pytest.raises(ConfigError) as exc_info:
        DietitianConfig.from_env(env)

    msg = str(exc_info.value)
    assert "WFS_MCP_URL" in msg
    assert secret not in msg


@pytest.mark.parametrize(
    "bad_agent_id",
    [
        "",
        "   ",
        "dietitian/canadian-food-guide",
        "bad agent",
        "a" * 65,
        "dietitian:canadian",
    ],
)
def test_config_rejects_invalid_agent_id_and_redacts_secret(bad_agent_id: str) -> None:
    secret = "super-sensitive-hearth-token-456"
    env = {
        "WFS_MCP_URL": "http://api:9001/mcp",
        "WFS_AGENT_ID": bad_agent_id,
        "HEARTH_SECRET": secret,
    }

    with pytest.raises(ConfigError) as exc_info:
        DietitianConfig.from_env(env)

    msg = str(exc_info.value)
    assert "WFS_AGENT_ID" in msg
    assert secret not in msg


def test_config_repr_and_str_redact_secret(tmp_path: Path) -> None:
    secret = "top-secret-value-xyz"
    config = DietitianConfig.from_env(
        {
            "WFS_MCP_URL": "http://api:9001/mcp",
            "HEARTH_SECRET": secret,
            "DIETITIAN_DB_PATH": str(tmp_path / "db.duckdb"),
        }
    )

    assert secret not in repr(config)
    assert secret not in str(config)


def test_store_first_run_bootstrap_and_idempotent_reinit(tmp_path: Path) -> None:
    db_path = tmp_path / "nested" / "private" / "dietitian.duckdb"
    assert not db_path.exists()

    with DietitianStore(db_path) as store:
        first = store.verify_health()
        assert db_path.exists()
        assert first["ok"] is True
        assert first["heartbeat"]

    with DietitianStore(db_path) as store:
        second = store.verify_health()
        assert second["ok"] is True
        assert second["heartbeat"]
        count = store.connection.execute(
            "SELECT COUNT(*) FROM agent_metadata WHERE key = 'bootstrap_heartbeat'"
        ).fetchone()[0]
        assert count == 1


def test_build_wfs_mcp_client_wires_streamable_http_headers(monkeypatch, tmp_path: Path) -> None:
    captured: dict[str, object] = {}

    class _CapturingMcpClient:
        def __init__(self, transport_callable=None, *, url=None, headers=None, **kwargs):
            captured["transport_callable"] = transport_callable
            captured["url"] = url
            captured["headers"] = headers

    monkeypatch.setattr("canadian_food_guide.mcp_client.MCPClient", _CapturingMcpClient)

    config = DietitianConfig.from_env(
        {
            "WFS_MCP_URL": "http://api:9001/mcp",
            "HEARTH_SECRET": "hearth-abc",
            "WFS_AGENT_ID": "dietitian.canadian-food-guide",
            "DIETITIAN_DB_PATH": str(tmp_path / "d.duckdb"),
        },
        require_secret=True,
    )

    headers = build_mcp_headers(config)
    assert headers == {
        "X-Hearth-Secret": "hearth-abc",
        "X-Agent-Id": "dietitian.canadian-food-guide",
    }

    build_wfs_mcp_client(config)
    assert captured["url"] == "http://api:9001/mcp"
    assert captured["headers"] == headers


def test_probe_mcp_tools_discovers_tools_and_classifies_errors() -> None:
    ok_client = _FakeMcpClient(tools=["list_recipe_manifest", "get_recipes", "set_suggestions"])
    assert probe_mcp_tools(ok_client) == [
        "list_recipe_manifest",
        "get_recipes",
        "set_suggestions",
    ]
    assert ok_client.called_methods == ["enter", "list_tools_sync", "exit"]

    err_401 = ExceptionGroup("eg", [_http_status_error(401, "Unauthorized")])
    with pytest.raises(McpProbeError) as exc_401:
        probe_mcp_tools(_FakeMcpClient(error=err_401), secret="my-secret-value")
    assert exc_401.value.kind == "unauthorized"
    assert "401" in str(exc_401.value)
    assert "my-secret-value" not in str(exc_401.value)

    err_400 = ExceptionGroup("eg", [_http_status_error(400, "Invalid X-Agent-Id")])
    with pytest.raises(McpProbeError) as exc_400:
        probe_mcp_tools(_FakeMcpClient(error=err_400))
    assert exc_400.value.kind == "invalid_agent_id"
    assert "400" in str(exc_400.value)
    assert "X-Agent-Id" in str(exc_400.value)

    conn_err = httpx.ConnectError("Connection refused")
    with pytest.raises(McpProbeError) as exc_conn:
        probe_mcp_tools(_FakeMcpClient(error=conn_err))
    assert exc_conn.value.kind == "unreachable"


def test_build_dietitian_agent_uses_strands_agent_with_offline_stub(tmp_path: Path) -> None:
    config = DietitianConfig.from_env(
        {
            "WFS_MCP_URL": "http://api:9001/mcp",
            "DIETITIAN_DB_PATH": str(tmp_path / "agent.duckdb"),
        }
    )

    with DietitianStore(config.db_path) as store:
        agent = build_dietitian_agent(config, store=store)
        assert isinstance(agent, Agent)
        assert isinstance(agent.model, StubOfflineModel)
        assert "ping_store" in agent.tool_names


def test_cli_hello_offline_and_check_mcp_stubbed(tmp_path: Path, capsys, monkeypatch) -> None:
    db_path = tmp_path / "cli" / "dietitian.duckdb"
    env_offline = {
        "WFS_MCP_URL": "http://api:9001/mcp",
        "DIETITIAN_DB_PATH": str(db_path),
    }

    exit_code = cli.main(["hello"], env=env_offline)
    captured = capsys.readouterr()
    assert exit_code == 0
    payload = json.loads(captured.out)
    assert payload["agent_id"] == "dietitian.canadian-food-guide"
    assert payload["db_path"] == str(db_path)
    assert payload["db_ok"] is True
    assert payload["mcp_checked"] is False
    assert payload["discovered_tools"] == []
    assert db_path.exists()

    missing_secret_code = cli.main(["hello", "--check-mcp"], env=env_offline)
    err_captured = capsys.readouterr()
    assert missing_secret_code != 0
    assert "HEARTH_SECRET" in err_captured.err

    fake_client = _FakeMcpClient(tools=["list_recipe_manifest", "get_recipes"])
    monkeypatch.setattr(
        "canadian_food_guide.cli.build_wfs_mcp_client",
        lambda _cfg: fake_client,
    )
    env_live = {
        "WFS_MCP_URL": "http://api:9001/mcp",
        "DIETITIAN_DB_PATH": str(db_path),
        "HEARTH_SECRET": "never-echo-this-secret",
    }
    live_code = cli.main(["hello", "--check-mcp"], env=env_live)
    live_captured = capsys.readouterr()
    assert live_code == 0
    assert "never-echo-this-secret" not in live_captured.out
    assert "never-echo-this-secret" not in live_captured.err
    live_payload = json.loads(live_captured.out)
    assert live_payload["mcp_checked"] is True
    assert live_payload["discovered_tools"] == ["list_recipe_manifest", "get_recipes"]
    assert "call_tool_sync" not in fake_client.called_methods

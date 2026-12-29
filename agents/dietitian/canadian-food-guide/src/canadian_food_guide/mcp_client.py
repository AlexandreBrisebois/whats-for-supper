from __future__ import annotations

from collections.abc import Iterator
from typing import Any

import httpx
import httpx2
from strands.tools.mcp import MCPClient

from canadian_food_guide.config import DietitianConfig


class McpProbeError(RuntimeError):
    """Raised when probing the WFS /mcp endpoint fails."""

    def __init__(self, kind: str, message: str) -> None:
        super().__init__(message)
        self.kind = kind


def build_mcp_headers(config: DietitianConfig) -> dict[str, str]:
    return {
        "X-Hearth-Secret": config.hearth_secret,
        "X-Agent-Id": config.agent_id,
    }


def build_wfs_mcp_client(config: DietitianConfig) -> MCPClient:
    return MCPClient(
        url=config.wfs_mcp_url,
        headers=build_mcp_headers(config),
    )


def _iter_exceptions(exc: BaseException) -> Iterator[BaseException]:
    stack: list[BaseException] = [exc]
    seen: set[int] = set()
    while stack:
        current = stack.pop()
        obj_id = id(current)
        if obj_id in seen:
            continue
        seen.add(obj_id)
        yield current
        if isinstance(current, BaseExceptionGroup):
            stack.extend(reversed(current.exceptions))
        if current.__cause__ is not None:
            stack.append(current.__cause__)
        if current.__context__ is not None:
            stack.append(current.__context__)


def _redact(text: str, secret: str) -> str:
    if secret and secret in text:
        return text.replace(secret, "<redacted>")
    return text


def _classify_probe_error(exc: BaseException, *, secret: str = "") -> McpProbeError:
    status_error_types = (httpx.HTTPStatusError, httpx2.HTTPStatusError)
    connect_error_types = (
        httpx.ConnectError,
        httpx.ConnectTimeout,
        httpx.ReadTimeout,
        httpx.NetworkError,
        httpx2.ConnectError,
        httpx2.ConnectTimeout,
        httpx2.ReadTimeout,
        httpx2.NetworkError,
        OSError,
    )

    for item in _iter_exceptions(exc):
        if isinstance(item, status_error_types):
            status = item.response.status_code
            if status == 401:
                return McpProbeError(
                    "unauthorized",
                    "MCP probe failed with HTTP 401: HEARTH_SECRET was rejected by /mcp.",
                )
            if status == 400:
                return McpProbeError(
                    "invalid_agent_id",
                    "MCP probe failed with HTTP 400: /mcp rejected the request or X-Agent-Id.",
                )
            return McpProbeError(
                f"http_{status}",
                _redact(f"MCP probe failed with HTTP {status}.", secret),
            )

    for item in _iter_exceptions(exc):
        if isinstance(item, connect_error_types):
            detail = _redact(str(item), secret)
            return McpProbeError(
                "unreachable",
                f"MCP probe could not reach WFS /mcp endpoint: {detail}",
            )

    detail = _redact(str(exc), secret)
    return McpProbeError("error", f"MCP probe failed: {detail}")


def _extract_tool_name(tool: Any) -> str:
    if isinstance(tool, str):
        return tool
    for attr in ("tool_name", "name"):
        value = getattr(tool, attr, None)
        if isinstance(value, str) and value:
            return value
    return str(tool)


def probe_mcp_tools(client: Any, *, secret: str = "") -> list[str]:
    try:
        with client:
            tools = client.list_tools_sync()
    except Exception as exc:
        raise _classify_probe_error(exc, secret=secret) from None

    return [_extract_tool_name(tool) for tool in tools]

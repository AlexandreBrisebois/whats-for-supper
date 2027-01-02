from __future__ import annotations

import json
import ssl
import uuid
from collections.abc import Iterator, Mapping, Sequence
from contextlib import asynccontextmanager
from typing import Any

import httpx
import httpx2
from mcp.client.streamable_http import streamable_http_client
from strands.tools.mcp import MCPClient

from canadian_food_guide.config import DietitianConfig

_STATUS_ERRORS = (httpx.HTTPStatusError, httpx2.HTTPStatusError)
_CONNECT_ERRORS = (
    httpx.ConnectError, httpx.ConnectTimeout, httpx.ReadTimeout, httpx.NetworkError,
    httpx2.ConnectError, httpx2.ConnectTimeout, httpx2.ReadTimeout, httpx2.NetworkError, OSError,
)


class McpProbeError(RuntimeError):
    """Raised when probing or calling the WFS /mcp endpoint fails."""

    def __init__(self, kind: str, message: str) -> None:
        super().__init__(message)
        self.kind = kind


def build_mcp_headers(config: DietitianConfig) -> dict[str, str]:
    headers: dict[str, str] = {"X-Agent-Id": config.agent_id}
    if config.auth_mode != "box_egress" or config.hearth_secret:
        headers["X-Hearth-Secret"] = config.hearth_secret
    return headers


def build_wfs_mcp_client(config: DietitianConfig) -> MCPClient:
    headers = build_mcp_headers(config)
    if config.ssl_cert_file is None:
        return MCPClient(url=config.wfs_mcp_url, headers=headers)
    cafile, url = str(config.ssl_cert_file), config.wfs_mcp_url

    @asynccontextmanager
    async def _transport():
        ssl_ctx = ssl.create_default_context(cafile=cafile)
        async with (
            httpx2.AsyncClient(headers=headers, verify=ssl_ctx) as http_client,
            streamable_http_client(url, http_client=http_client) as streams,
        ):
            yield streams

    return MCPClient(_transport)


def _iter_exceptions(exc: BaseException) -> Iterator[BaseException]:
    stack: list[BaseException] = [exc]
    seen: set[int] = set()
    while stack:
        current = stack.pop()
        if id(current) in seen:
            continue
        seen.add(id(current))
        yield current
        if isinstance(current, BaseExceptionGroup):
            stack.extend(reversed(current.exceptions))
        if current.__cause__ is not None:
            stack.append(current.__cause__)
        if current.__context__ is not None:
            stack.append(current.__context__)


def _redact(text: str, secret: str) -> str:
    return text.replace(secret, "<redacted>") if secret and secret in text else text


def _classify_probe_error(exc: BaseException, *, secret: str = "") -> McpProbeError:
    items = list(_iter_exceptions(exc))
    for item in items:
        if isinstance(item, _STATUS_ERRORS):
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
                f"http_{status}", _redact(f"MCP probe failed with HTTP {status}.", secret)
            )
    for item in items:
        if isinstance(item, _CONNECT_ERRORS):
            return McpProbeError(
                "unreachable",
                f"MCP probe could not reach WFS /mcp endpoint: {_redact(str(item), secret)}",
            )
    return McpProbeError("error", f"MCP probe failed: {_redact(str(exc), secret)}")


def _extract_tool_name(tool: Any) -> str:
    if isinstance(tool, str):
        return tool
    for attr in ("tool_name", "name"):
        if isinstance(val := getattr(tool, attr, None), str) and val:
            return val
    return str(tool)


def probe_mcp_tools(client: Any, *, secret: str = "") -> list[str]:
    try:
        with client:
            tools = client.list_tools_sync()
    except Exception as exc:
        raise _classify_probe_error(exc, secret=secret) from None
    return [_extract_tool_name(tool) for tool in tools]


def _get_attr(obj: Any, name: str) -> Any:
    return obj.get(name) if isinstance(obj, Mapping) else getattr(obj, name, None)


def _parse_mcp_result(result: Any, *, tool_name: str, secret: str = "") -> Any:
    if result is None:
        return {}
    if _get_attr(result, "status") == "error" or _get_attr(result, "isError") is True:
        raise McpProbeError(
            "tool_error", _redact(f"MCP tool '{tool_name}' returned an error result.", secret)
        )
    structured = _get_attr(result, "structuredContent")
    if structured is None:
        structured = _get_attr(result, "structured_content")
    if structured is not None:
        return structured
    content = _get_attr(result, "content")
    if isinstance(content, list):
        for block in content:
            if (json_val := _get_attr(block, "json")) is not None:
                return json_val
        for block in content:
            text_val = _get_attr(block, "text")
            if isinstance(text_val, str) and text_val.strip():
                try:
                    return json.loads(text_val)
                except json.JSONDecodeError:
                    return {"text": text_val}
        return {}
    return dict(result) if isinstance(result, Mapping) else result


def call_mcp_json(
    client: Any,
    name: str,
    arguments: Mapping[str, Any] | None = None,
    *,
    tool_use_id: str | None = None,
    secret: str = "",
) -> Any:
    call_id = tool_use_id or f"{name}-{uuid.uuid4().hex[:8]}"
    try:
        result = client.call_tool_sync(call_id, name, dict(arguments or {}))
    except Exception as exc:
        raise _classify_probe_error(exc, secret=secret) from None
    return _parse_mcp_result(result, tool_name=name, secret=secret)


def list_recipe_manifest(
    client: Any, *, updated_since: str | None = None, secret: str = ""
) -> dict[str, Any]:
    args = {"updatedSince": updated_since} if updated_since else {}
    payload = call_mcp_json(client, "list_recipe_manifest", args, secret=secret)
    return payload if isinstance(payload, dict) else {"entries": payload or []}


def get_recipes_batched(
    client: Any, recipe_ids: Sequence[str], *, batch_size: int = 10, secret: str = ""
) -> list[dict[str, Any]]:
    if not (1 <= batch_size <= 50):
        raise ValueError("batch_size must be between 1 and 50.")
    ids = [str(rid) for rid in recipe_ids if rid]
    queue = [ids[i : i + batch_size] for i in range(0, len(ids), batch_size)]
    recipes: list[dict[str, Any]] = []
    while queue:
        chunk = queue.pop(0)
        try:
            payload = call_mcp_json(client, "get_recipes", {"recipeIds": chunk}, secret=secret)
        except McpProbeError as exc:
            if exc.kind in {"unauthorized", "invalid_agent_id", "unreachable"} or len(chunk) <= 1:
                raise
            mid = len(chunk) // 2
            queue = [chunk[:mid], chunk[mid:], *queue]
            continue
        batch = payload if isinstance(payload, list) else (
            (payload.get("recipes") or payload.get("items") or [])
            if isinstance(payload, dict) else []
        )
        recipes.extend(item for item in batch if isinstance(item, dict))
    return recipes


def get_meal_plans(
    client: Any, *, from_week_offset: int = -12, to_week_offset: int = 2, secret: str = ""
) -> dict[str, Any]:
    args = {"fromWeekOffset": from_week_offset, "toWeekOffset": to_week_offset}
    payload = call_mcp_json(client, "get_meal_plans", args, secret=secret)
    return payload if isinstance(payload, dict) else {"weeks": payload or []}


def get_historical_interest(client: Any, *, secret: str = "") -> dict[str, Any]:
    payload = call_mcp_json(client, "get_historical_interest", {}, secret=secret)
    return payload if isinstance(payload, dict) else {"items": payload or []}
def list_my_suggestions(client: Any, *, secret: str = "") -> dict[str, Any]:
    payload = call_mcp_json(client, "list_my_suggestions", {}, secret=secret)
    return payload if isinstance(payload, dict) else {"items": payload or []}
def set_suggestions(
    client: Any, items: Sequence[Mapping[str, Any]], *, secret: str = ""
) -> dict[str, Any]:
    payload = call_mcp_json(
        client, "set_suggestions", {"items": [dict(i) for i in items]}, secret=secret
    )
    return payload if isinstance(payload, dict) else {"result": payload}
def remove_suggestions(
    client: Any, recipe_ids: Sequence[str], *, secret: str = ""
) -> dict[str, Any]:
    payload = call_mcp_json(
        client, "remove_suggestions", {"recipeIds": list(recipe_ids)}, secret=secret
    )
    return payload if isinstance(payload, dict) else {"result": payload}

from __future__ import annotations

import asyncio
import copy
import hmac
import os
from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

import yaml
from fastapi import Depends, FastAPI, HTTPException, Request, status
from fastapi.openapi.docs import get_swagger_ui_html
from fastapi.responses import HTMLResponse, JSONResponse

from canadian_food_guide.config import DietitianConfig
from canadian_food_guide.mcp_client import McpProbeError
from canadian_food_guide.ops.scheduler import heartbeat_loop


def _resolve_openapi_path() -> Path:
    override = os.environ.get("DIETITIAN_OPENAPI_PATH", "").strip()
    if override:
        return Path(override)
    container_path = Path("/app/openapi.yaml")
    if container_path.is_file():
        return container_path
    return Path(__file__).resolve().parents[3] / "openapi.yaml"


OPENAPI_PATH = _resolve_openapi_path()


def load_openapi_spec(path: Path | None = None) -> dict[str, Any]:
    target = path if path is not None else _resolve_openapi_path()
    return yaml.safe_load(target.read_text(encoding="utf-8"))


def verify_bearer_token(request: Request) -> None:
    """Validate Bearer token using constant-time comparison."""
    expected = request.app.state.config.mgmt_token
    if not expected:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Management API token is not configured.",
        )
    auth = request.headers.get("Authorization", "")
    scheme, _, token = auth.partition(" ")
    if scheme.lower() != "bearer" or not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing or invalid Bearer token.",
        )
    if not hmac.compare_digest(token.encode("utf-8"), expected.encode("utf-8")):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid Bearer token.",
        )


def create_app(
    config: DietitianConfig | None = None,
    *,
    enable_scheduler: bool = False,
    mcp_client_factory: Callable[[DietitianConfig], Any] | None = None,
) -> FastAPI:
    cfg = config if config is not None else DietitianConfig.from_env()
    spec = load_openapi_spec()

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        stop_event = asyncio.Event()
        task: asyncio.Task[None] | None = None
        if enable_scheduler:
            task = asyncio.create_task(heartbeat_loop(app.state, stop_event))
        try:
            yield
        finally:
            stop_event.set()
            if task is not None:
                task.cancel()
                try:
                    await task
                except asyncio.CancelledError:
                    pass

    app = FastAPI(
        title=spec["info"]["title"],
        version=spec["info"]["version"],
        docs_url=None,
        redoc_url=None,
        lifespan=lifespan,
    )
    app.state.config = cfg
    app.state.op_lock = asyncio.Lock()
    app.state.mcp_client_factory = mcp_client_factory

    def _custom_openapi() -> dict[str, Any]:
        return copy.deepcopy(spec)

    app.openapi = _custom_openapi  # type: ignore[method-assign]

    @app.exception_handler(McpProbeError)
    async def _mcp_error_handler(_request: Request, exc: McpProbeError) -> JSONResponse:
        return JSONResponse(status_code=502, content={"detail": str(exc)})

    @app.get("/docs", include_in_schema=False)
    async def swagger_ui(request: Request) -> HTMLResponse:
        prefix = request.headers.get("X-Forwarded-Prefix", cfg.root_path).strip().rstrip("/")
        if prefix and not prefix.startswith("/"):
            prefix = f"/{prefix}"
        return get_swagger_ui_html(
            openapi_url=f"{prefix}/openapi.json",
            title=f"{spec['info']['title']} — Docs",
        )

    from canadian_food_guide.api import routes_ops, routes_rounds

    app.include_router(routes_ops.public_router)
    app.include_router(routes_ops.router, dependencies=[Depends(verify_bearer_token)])
    app.include_router(routes_rounds.router, dependencies=[Depends(verify_bearer_token)])
    return app

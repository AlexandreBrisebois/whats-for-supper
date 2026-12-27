# Proposal

## Why

**Priority tier:** `P1 Should-Have`

Before building real nutritional reasoning and meal-history analytics for the household's first autonomous assistant, the repository needs a clean, runnable top-level home (`agents/`) and a minimal "hello world" skeleton for the Dietitian Agent (`agents/dietitian/`). Grounded in `docs/design/creative-direction-north-star.md` (*Carry the work, preserve choice*), establishing a clean, isolated agent runtime boundary now ensures the future Dietitian Agent communicates strictly through the household's MCP surface (`/mcp`) without coupling to `api/` internals or disrupting `pwa/`.

Today, the repository contains `./api` (`.NET 11` backend) and `./pwa` (Next.js 15 frontend), with no top-level `./agents/` runtime directory, no Strands Agents SDK project skeleton, no private DuckDB storage bootstrap, and no opt-in container wiring on `wfs-internal`.

## Outcome and Scope

Success is established when:

1. Top-level `agents/` exists with `agents/README.md` documenting shared WFS agent boundary conventions (`WFS_MCP_URL`, `HEARTH_SECRET`, `X-Agent-Id`, and `wfs-internal` networking—without dictating any shared language or database).
2. `agents/dietitian/` provides a runnable Python (`uv`) "hello world" agent skeleton using the **Strands Agents SDK** and its own private **DuckDB** store:
   - Loads and validates runtime configuration from environment variables (`WFS_MCP_URL`, `HEARTH_SECRET`, `WFS_AGENT_ID` defaulting to `dietitian`, `DIETITIAN_DB_PATH`, and model/dry-run settings) with actionable startup errors and zero secret logging.
   - Initializes and verifies its private DuckDB database file (creating a minimal bootstrap/heartbeat metadata table and proving read/write round-trip).
   - Instantiates a minimal Strands agent wired to a Streamable HTTP `MCPClient` (passing `X-Hearth-Secret` and `X-Agent-Id`) and provides a deterministic `hello` / health-check CLI mode that executes cleanly offline (in unit tests with stubbed MCP/model boundaries) and can smoke-test tool discovery against a live `/mcp` endpoint.
3. `agents/dietitian/Dockerfile` builds a standalone slim container image and `docker/compose/agents.yml` wires an opt-in `dietitian` service (via Compose profile `agents`, mounting a dedicated `dietitian_data` volume on `wfs-internal`), without altering existing `api` or `pwa` containers.

### Explicit Deferrals

- **Dietitian domain behavior (nutritional profiling, meal-history ingestion into DuckDB, recipe/ingredient analysis, suggestion ranking, and recurring scheduling):** Explicitly deferred to a subsequent OpenSpec once this hello-world harness is verified.
- **WFS `/mcp` server and `/api/suggestions` implementation:** Owned separately by `openspec/changes/add-agent-mcp-server/`. This scaffold validates its MCP client contract against a mock/stub MCP boundary in unit tests and supports live `/mcp` smoke checks once `add-agent-mcp-server` is applied.
- **Shared multi-agent Python library (`agents/shared/`):** Intentionally omitted; each agent under `agents/<agent-name>/` owns its own stack and storage (DuckDB is private to `agents/dietitian/`).

## What Changes

- Add top-level `agents/README.md` defining the repository-level boundary for standalone runtime agents (`agents/<agent-name>/`).
- Add `agents/dietitian/` Python (`uv`) package skeleton using `strands-agents` and `duckdb` with configuration loading, private DuckDB bootstrap, Strands + Streamable HTTP `MCPClient` hello-world wiring, `pytest` test suite, `ruff` config, and `Dockerfile`.
- Add opt-in `docker/compose/agents.yml` (profile `agents`) connecting `dietitian` to `wfs-internal` (`http://api:9001/mcp`) with a dedicated `dietitian_data` volume.
- Add Python/DuckDB ignore patterns (`agents/**/.venv/`, `*.duckdb`, `*.duckdb.wal`, `.pytest_cache/`, `**/__pycache__/`) to `.gitignore`.

## Capabilities

### New Capabilities

- `dietitian-agent`: Standalone Strands Agents SDK runtime harness and private DuckDB bootstrap under `agents/dietitian/`, including configuration validation, Streamable HTTP MCP client connectivity, hello-world CLI invocation, and opt-in container packaging.

### Modified Capabilities

None.

## Impact

- **Agents (`agents/`):** New top-level directory (`agents/README.md`, `agents/dietitian/**`).
- **Docker & Git hygiene:** New opt-in `docker/compose/agents.yml` and `.gitignore` additions; zero changes to `api/`, `pwa/`, `specs/openapi/`, or `docker/compose/apps.yml`.

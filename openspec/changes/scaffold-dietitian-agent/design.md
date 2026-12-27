# Design

## Context and Existing Ownership

Refer to `proposal.md` for motivation and scope, and `specs/dietitian-agent/spec.md` for normative behavior.

### Observed Repository Layout & Seams

- **Top-level runtime services:** `api/` (`.NET 11` `RecipeApi`, container `whats-for-supper-api` on `wfs-proxy` and `wfs-internal` networks in `docker/compose/apps.yml`) and `pwa/` (Next.js 15 PWA, container `whats-for-supper-pwa`).
- **Reserved agent-adjacent paths:** `.agents/` owns coding-assistant rules/skills/prompts; `scripts/agent/` owns developer/CI harness scripts; `api/src/RecipeApi/Services/Agents/` owns internal recipe-ingestion LLM processors. None of those host standalone runtime household agents.
- **MCP boundary:** `openspec/changes/add-agent-mcp-server/` defines the embedded Streamable HTTP `/mcp` endpoint inside `api/` (`http://api:9001/mcp` on `wfs-internal`), authenticated via `X-Hearth-Secret` (or HMAC Bearer token) and `X-Agent-Id`.
- **Root Python tooling:** `tasks/quality.yml` runs `ruff` and `vulture` on `scripts/` using the root `.venv`. Keeping `agents/dietitian/` isolated with its own `pyproject.toml` and `uv` environment prevents dependency collisions between agent runtimes and repo harness scripts.

## Decisions and Tradeoffs

### 1. Repository Placement & Multi-Agent Isolation

- **Option A — Top-level `agents/<agent-name>/` (`agents/dietitian/`):** Mirrors `api/` and `pwa/` as an independently buildable, containerizable runtime unit; enforces the Anti-Corruption Layer by making direct imports from `api/` impossible; lets each future agent choose its own language and private storage.
- **Option B — Nested inside `api/src/` or `scripts/`:** Blurs server vs. client boundaries, couples agent dependencies to backend or CI tooling, and forces a single runtime stack across future agents.
- **Strong Recommendation: Option A.** Create `agents/README.md` (documenting only the shared external boundary: `/mcp`, `/api/suggestions`, `X-Agent-Id`, and `wfs-internal`) and `agents/dietitian/` (owning its Python + Strands Agents SDK + DuckDB stack privately).

### 2. Runtime Stack for `agents/dietitian/`

- **Option A — Python 3.12+ with `uv`, `strands-agents`, and `duckdb`:** Uses the primary, most feature-complete Strands Agents SDK alongside Python's first-class embedded `duckdb` driver and `ruff`/`pytest` tooling.
- **Option B — TypeScript (`@strands-agents/sdk`) + DuckDB Node bindings:** Shares Node/TS conventions with `pwa/`, but uses the newer TS Strands SDK and heavier native DuckDB Node bindings.
- **Strong Recommendation: Option A.** Best fit for Strands harness capabilities and DuckDB analytical workloads.

### 3. Internal Module Seam (`Design-It-Twice`)

- **Shape A — Monolithic `main.py`:** Directly reads `os.environ`, runs `duckdb.connect()`, builds `MCPClient`, and invokes `Agent()` inline—hard to unit-test offline without live LLM/MCP servers.
- **Shape B — Thin explicit-dependency modules under `agents/dietitian/src/dietitian/` (`Design-It-Twice` winner):**
  - `config.py`: `DietitianConfig.from_env(environ)` — validates `WFS_MCP_URL`, `HEARTH_SECRET`, `WFS_AGENT_ID` (default `dietitian`, regex `^[A-Za-z0-9._-]{1,64}$`), `DIETITIAN_DB_PATH` (default `/data/dietitian.duckdb` or local `./data/dietitian.duckdb`), with redacted `__repr__` so secrets never leak.
  - `store.py`: `DietitianStore(db_path)` — creates parent directory, opens DuckDB connection, idempotently creates `agent_metadata(key VARCHAR PRIMARY KEY, value VARCHAR NOT NULL, updated_at TIMESTAMPTZ NOT NULL)`, writes/reads a `bootstrap_heartbeat` row, and exposes `verify_health()` + context-manager cleanup.
  - `mcp_client.py`: `build_wfs_mcp_client(config)` — constructs a Strands Streamable HTTP `MCPClient` targeting `config.wfs_mcp_url` with `X-Hearth-Secret` and `X-Agent-Id` headers, plus `probe_mcp_tools(client)` returning discovered tool names with distinct error messages for connection vs. `401`/`400` failures.
  - `agent.py`: `build_dietitian_agent(config, tools=..., model=...)` — constructs a minimal hello-world Strands `Agent` with a tiny local `@tool` (`ping_store`) demonstrating Strands harness + DuckDB tool wiring without requiring live LLM calls during offline smoke tests.
  - `cli.py`: Entrypoint (`dietitian hello [--check-mcp]`) orchestrating config validation, DuckDB health check, Strands agent construction, optional `--check-mcp` tool discovery, and structured JSON/text summary output.
- **Strong Recommendation: Shape B.** Every external seam (environment, filesystem DuckDB path, Streamable HTTP MCP transport, LLM model provider) is injected explicitly, enabling fast offline `pytest` verification and clean extension in the subsequent Dietitian Agent OpenSpec.

## First Observable Slice

A single cohesive vertical slice establishes the entire hello-world skeleton:

1. Create `agents/README.md`, `agents/dietitian/pyproject.toml`, `agents/dietitian/src/dietitian/{__init__,config,store,mcp_client,agent,cli}.py`, `agents/dietitian/tests/`, `agents/dietitian/Dockerfile`, `docker/compose/agents.yml`, and `.gitignore` entries.
2. Run `uv run pytest` and `uv run ruff check` inside `agents/dietitian/` verifying config validation & secret redaction, real DuckDB file creation/idempotent bootstrap/read-back, Strands `Agent` construction with a local tool, Streamable HTTP MCP client header wiring + mock HTTP probe (`200`, `401`, unreachable), and `dietitian hello` CLI exit `0`.
3. Validate `docker compose -f docker/compose/infrastructure.yml -f docker/compose/apps.yml -f docker/compose/agents.yml --profile agents config` parses cleanly without affecting default `api`/`pwa` compose startup.

## Persistence and Side Effects

- **Private DuckDB Store:** `agents/dietitian/` owns `DIETITIAN_DB_PATH` exclusively (mounted to dedicated Docker volume `dietitian_data:/data` in `docker/compose/agents.yml`). No connection string or credentials for WFS PostgreSQL are ever passed to the container.
- **Zero Household Side Effects:** This hello-world scaffold never calls any mutating WFS MCP tool (`set_suggestions` / `remove_suggestions`) or `/api/suggestions` write endpoint.

## Compatibility, Rollout and Reversal

- **Additive & Opt-In:** `agents/` and `docker/compose/agents.yml` (gated behind Compose `profiles: [agents]`) are purely additive. Existing `task up`, `task verify`, `api/`, and `pwa/` workflows remain untouched.
- **Reversal:** Removing `agents/` and `docker/compose/agents.yml` leaves the rest of the repository unchanged.

## Operational Diagnosis

- `DietitianConfig` masks `hearth_secret` in `__repr__` and error output so startup failures never expose credentials.
- `dietitian hello` emits a structured summary containing `agent_id`, `db_path`, `db_ok`, `mcp_checked`, and `discovered_tools` (when `--check-mcp` is used) to distinguish config errors, DuckDB path/permission issues, MCP network errors, and `401` auth rejections.

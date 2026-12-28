# Tasks

## 1. Multi-Agent `agents/` Boundary Guide and Hello-World `agents/dietitian/` Skeleton

**Outcome and scenarios:** Establish top-level `agents/README.md` (documenting the pure `/mcp` Agent BFF contract, per-agent `X-Agent-Id` isolation, `boost`/`show`/`hide` multi-agent composition, and private storage rules for `agents/dietitian/` and future peer agents like `agents/grocery-specials/`), `.gitignore` rules, and the `agents/dietitian/` Python (`uv`) skeleton with validated config, private DuckDB bootstrap, Strands Agents SDK + Streamable HTTP `MCPClient` wiring, and `dietitian hello [--check-mcp]` CLI entrypoint. Covers `dietitian-agent` (*Document the shared multi-agent MCP boundary without coupling peer agent stacks*, *Validate Dietitian Agent configuration at startup without leaking secrets*, *Bootstrap and verify the agent's private analytical store*, *Connect to WFS over Streamable HTTP MCP with household authentication*, *Execute a hello-world harness invocation via CLI*).
**Owners and boundaries:**
- `agents/README.md`
- `.gitignore`
- `agents/dietitian/pyproject.toml`, `agents/dietitian/uv.lock`
- `agents/dietitian/src/dietitian/__init__.py`
- `agents/dietitian/src/dietitian/config.py`
- `agents/dietitian/src/dietitian/store.py`
- `agents/dietitian/src/dietitian/mcp_client.py`
- `agents/dietitian/src/dietitian/agent.py`
- `agents/dietitian/src/dietitian/cli.py`
- `agents/dietitian/tests/test_hello_harness.py`
**Dependencies and prerequisites:** `uv` / Python 3.12+ available locally. Zero changes to `api/`, `pwa/`, or `specs/openapi/`.
**Acceptance boundary:** Real `duckdb` file creation/idempotent bootstrap in `tmp_path`, real `strands-agents` `Agent` + `@tool` harness construction, real `DietitianConfig` validation and secret-redaction checks, and stubbed Streamable HTTP `/mcp` transport (`200` tool list, `401` auth error, `400` agent-id error, connection refused) executed via `uv run pytest`.

- [ ] 1.1 Create `agents/dietitian/pyproject.toml` (declaring `strands-agents`, `duckdb`, and dev dependencies `pytest`, `ruff`, plus console script `dietitian = "dietitian.cli:main"`), run `uv sync`, and write red tests in `agents/dietitian/tests/test_hello_harness.py` asserting: (a) `DietitianConfig.from_env` defaults `agent_id` to `dietitian`, rejects malformed `WFS_MCP_URL` or invalid `WFS_AGENT_ID` outside `^[A-Za-z0-9._-]{1,64}$`, and never leaks `HEARTH_SECRET` in `repr` or error text; (b) `DietitianStore` creates missing parent dirs + DuckDB file, idempotently creates `agent_metadata`, and passes read/write health verification on repeated runs; (c) `build_wfs_mcp_client` configures Streamable HTTP headers (`X-Hearth-Secret`, `X-Agent-Id`) targeting `/mcp` and `probe_mcp_tools` distinguishes tool discovery, `401`, `400`, and unreachable errors; and (d) `dietitian hello` exits `0` offline with structured status output and makes zero mutation calls; run `uv --directory agents/dietitian run pytest` and observe failure before implementation.
- [ ] 1.2 Implement `config.py`, `store.py`, `mcp_client.py` (usable both for deterministic Python MCP tool calls and Strands `Agent` sessions), `agent.py` (minimal Strands `Agent` + local `ping_store` `@tool`), and `cli.py`, author `agents/README.md` (documenting the pure `/mcp` Agent BFF contract, `list_recipe_manifest` + Schema.org v3 `get_recipes` sync pattern, `boost`/`show`/`hide` multi-agent composition, and per-agent private storage for `dietitian` and future peer agents like `grocery-specials`), and add `agents/**/.venv/`, `*.duckdb`, `*.duckdb.wal`, `.pytest_cache/`, and `**/__pycache__/` to `.gitignore`; run `uv --directory agents/dietitian run pytest` and `uv --directory agents/dietitian run ruff check src tests` to green.
- [ ] 1.3 Run `uv --directory agents/dietitian run dietitian hello` against a temporary `DIETITIAN_DB_PATH` (verifying exit `0`, structured output, created DuckDB file, and zero secret echo) and verify invalid-config exit non-zero behavior.

## 2. Opt-In Container Packaging and Multi-Agent Compose Wiring

**Outcome and scenarios:** Package `agents/dietitian/` as a standalone slim Docker image and add an opt-in `docker/compose/agents.yml` service (`profiles: [agents]`) on `wfs-internal` with a dedicated `dietitian_data` volume, structured cleanly for future peer agent containers alongside `dietitian` without altering default `api` or `pwa` startup. Covers `dietitian-agent` (*Package the Dietitian Agent as an opt-in container on the internal network*).
**Owners and boundaries:**
- `agents/dietitian/Dockerfile`
- `agents/dietitian/.dockerignore`
- `docker/compose/agents.yml`
**Dependencies and prerequisites:** Depends on Slice 1 (`agents/dietitian/pyproject.toml` and `src/dietitian/`).
**Acceptance boundary:** `docker compose config` validation across both default stack (without `agents` profile) and `--profile agents` stack, plus `docker build` (when Docker daemon is available) running `dietitian hello` inside the built image.

- [ ] 2.1 Author `agents/dietitian/Dockerfile` (slim Python 3.12 + `uv` build, non-root user, `/data` volume path, default `dietitian hello` entrypoint) and `agents/dietitian/.dockerignore`, plus opt-in `docker/compose/agents.yml` defining `dietitian` under `profiles: [agents]` on `wfs-internal` with `WFS_MCP_URL=http://api:9001/mcp`, `WFS_AGENT_ID=dietitian`, `DIETITIAN_DB_PATH=/data/dietitian.duckdb`, `HEARTH_SECRET=${HEARTH_SECRET}`, and dedicated volume `dietitian_data:/data`.
- [ ] 2.2 Validate compose merging (`docker compose -f docker/compose/infrastructure.yml -f docker/compose/apps.yml -f docker/compose/agents.yml --profile agents config`) confirming `dietitian` attaches to `wfs-internal` with `dietitian_data` and default `docker compose -f docker/compose/infrastructure.yml -f docker/compose/apps.yml config` remains unaffected; if Docker daemon is running, build `agents/dietitian` and execute `dietitian hello` in the container.

## 3. Final Integration and Verification

- [ ] 3.1 Reconcile every requirement and scenario in `specs/dietitian-agent/spec.md` against passing test evidence (`uv --directory agents/dietitian run pytest`, `uv --directory agents/dietitian run ruff check src tests`, and Compose validation), review `git diff` for scope and zero secret/artifact leakage, and run `task verify` across changed paths, recording final statuses and `record_path`.

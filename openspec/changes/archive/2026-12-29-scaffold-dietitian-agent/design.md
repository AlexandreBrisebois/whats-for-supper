# Design

## Context and Existing Ownership

Refer to `proposal.md` for motivation and scope, and `specs/dietitian-agent/spec.md` for normative behavior.

### Observed Repository Layout & Seams

- **Top-level runtime services:** `api/` (`.NET 11` `RecipeApi`, container `whats-for-supper-api` on `wfs-proxy` and `wfs-internal` networks in `docker/compose/apps.yml`) and `pwa/` (Next.js 15 PWA, container `whats-for-supper-pwa`).
- **Reserved agent-adjacent paths:** `.agents/` owns coding-assistant rules/skills/prompts; `scripts/agent/` owns developer/CI harness scripts; `api/src/RecipeApi/Services/Agents/` owns internal recipe-ingestion LLM processors. None of those host standalone autonomous household agents.
- **Pure `/mcp` Agent BFF boundary:** The shipped `agent-mcp-server` capability in `api/` (`Api/Infrastructure/DependencyInjection/McpServiceCollectionExtensions.cs`, `AgentIdResolver.cs`) hosts the embedded Streamable HTTP `/mcp` endpoint (`http://api:9001/mcp` on `wfs-internal`), authenticated via `X-Hearth-Secret` (or HMAC Bearer token) and `X-Agent-Id` (`^[A-Za-z0-9._-]+$`, 1–64 chars, no `/`). There is no REST `/api/suggestions` dependency; all cookbook sync (`list_recipe_manifest`, batch Schema.org v3 `get_recipes`), meal-plan/portion/extra history (`get_meal_plans`), interest/open-match reads (`get_historical_interest`), and TTL-bounded `boost`/`show`/`hide` writes (`set_suggestions`, `list_my_suggestions`, `remove_suggestions`) occur over `/mcp`.
- **Root Python tooling:** `tasks/quality.yml` runs `ruff` and `vulture` on `scripts/` using the root `.venv`. Keeping each `agents/<family>/<agent>/` leaf directory isolated with its own manifest (`pyproject.toml` and `uv` environment for `agents/dietitian/canadian-food-guide/`) prevents dependency collisions between sibling/peer agents and repo harness scripts.

## Decisions and Tradeoffs

### 1. Repository Placement & Multi-Agent Peer Isolation (`agents/<family>/<agent>/`)

- **Option A — Three-level standalone leaf agents `agents/<family>/<agent>/` (`agents/dietitian/canadian-food-guide/`, room for `agents/dietitian/<other-guide>/` and `agents/grocery-specials/<source>/`) with zero shared code or shared DB:** Mirrors `api/` and `pwa/` as independently buildable, containerizable runtime units; groups related agents by family namespace without coupling their stacks or release cycles; enforces the Anti-Corruption Layer by making direct imports from `api/` or WFS PostgreSQL impossible; and collaborates strictly through flat `X-Agent-Id` identities on `/mcp` (`dietitian.canadian-food-guide`, `grocery-specials.<source>`, where `/mcp` resolves `boost` > `show` > `hide` and rewards multi-agent `boost` agreement).
- **Option B — Nested inside `api/src/`, `scripts/`, or a shared `agents/dietitian/` engine with profile subdirectories:** Blurs server vs. client boundaries, couples sibling agents' dependencies and DuckDB schemas together, and forces one language/runtime shape across families such as `grocery-specials/`.
- **Strong Recommendation: Option A.** Create `agents/README.md` documenting only the shared external `/mcp` BFF contract (`WFS_MCP_URL`, `HEARTH_SECRET`, flat `<family>.<agent>` `X-Agent-Id`, `boost`/`show`/`hide` overlay semantics, and `wfs-internal`), while `agents/dietitian/canadian-food-guide/` owns its Python + Strands Agents SDK + DuckDB stack privately.

### 2. Runtime Stack & Domain Ownership Boundary for `agents/dietitian/canadian-food-guide/`

- **Option A — Python 3.12+ with `uv`, `strands-agents`, and private `duckdb` (owning Food Guide & ETL locally):** Uses the primary Strands Agents SDK alongside Python's embedded `duckdb` engine. Crucially, this cleanly separates **deterministic Python MCP ETL** from **LLM reasoning**:
  - In follow-up domain slices, deterministic Python code invokes `/mcp` `list_recipe_manifest(updatedSince?)` and batch `get_recipes(recipeIds)` directly over MCP JSON-RPC to mirror canonical Schema.org v3 `recipe.json` documents (`recipeYield`, `HowToSupply` quantities/packages, `HowToStep`, `NutritionInformation`) and `get_meal_plans` history into DuckDB—**without** burning LLM context tokens on full cookbook sync.
  - All Canadian Food Guide targets, dietary exclusions, non-supper baseline assumptions, `times_boosted_without_selection` backoff counters, minimum Discovery deck-floor guards, and CLI/log **Cookbook Gap Digests** remain 100% inside `agents/dietitian/canadian-food-guide/`, keeping WFS free of clinical nutrition tables or nag UI.
- **Option B — TypeScript (`@strands-agents/sdk`) + DuckDB Node bindings or storing dietary state inside WFS:** Uses heavier native Node DuckDB bindings or leaks dietitian-specific rules into WFS PostgreSQL.
- **Strong Recommendation: Option A.** Best fit for Strands harness ergonomics, DuckDB analytical SQL over Schema.org `recipe.json` payloads, and strict WFS North Star preservation.

### 3. Internal Module Seam (`Design-It-Twice`)

- **Shape A — Monolithic `main.py`:** Directly reads `os.environ`, runs `duckdb.connect()`, builds `MCPClient`, and invokes `Agent()` inline—hard to unit-test offline without live LLM/MCP servers and awkward to extend with deterministic DuckDB sync + food-guide modules next.
- **Shape B — Thin explicit-dependency modules under `agents/dietitian/canadian-food-guide/src/canadian_food_guide/` (`Design-It-Twice` winner):**
  - `config.py`: `DietitianConfig.from_env(environ, require_secret=False)` — validates `WFS_MCP_URL`, `HEARTH_SECRET` (optional for offline `hello`, required fast-fail when `require_secret=True` / `--check-mcp`), `WFS_AGENT_ID` (default `dietitian.canadian-food-guide`, regex `^[A-Za-z0-9._-]{1,64}$`, no `/`), `DIETITIAN_DB_PATH` (default `/data/dietitian.duckdb` or local `./data/dietitian.duckdb`), with redacted `__repr__` so secrets never leak.
  - `store.py`: `DietitianStore(db_path)` — creates parent directory, opens DuckDB connection, idempotently creates `agent_metadata(key VARCHAR PRIMARY KEY, value VARCHAR NOT NULL, updated_at TIMESTAMPTZ NOT NULL)` (ready to hold `last_manifest_sync_at` and schema version in the domain slice), writes/reads a `bootstrap_heartbeat` row, and exposes `verify_health()` + context-manager cleanup.
  - `mcp_client.py`: `build_wfs_mcp_client(config)` — constructs a Streamable HTTP `MCPClient` targeting `config.wfs_mcp_url` with `X-Hearth-Secret` and `X-Agent-Id` headers (usable both by deterministic Python sync callers and Strands `Agent` tool sessions), plus `probe_mcp_tools(client)` returning discovered `/mcp` tool names with distinct error messages for connection vs. `401`/`400` failures.
  - `agent.py`: `build_dietitian_agent(config, tools=..., model=...)` — constructs a minimal hello-world Strands `Agent` with a local `@tool` (`ping_store`) and an explicit local/stub Strands `Model` default in offline `hello` mode so `strands.Agent()` never attempts Amazon Bedrock or cloud credential resolution offline.
  - `cli.py`: Entrypoint (`dietitian-cfg hello [--check-mcp]`) orchestrating config validation, DuckDB health check, Strands agent construction, optional `--check-mcp` live `/mcp` tool discovery (requiring `HEARTH_SECRET`), and structured JSON/text summary output (extensible to `dietitian-cfg sync` / `dietitian-cfg curate` / `dietitian-cfg gap-report` in the follow-up domain OpenSpec).
- **Strong Recommendation: Shape B.** Every external seam is injected explicitly, enabling fast offline `pytest` verification today and clean layering of the DuckDB cookbook mirror, Canadian Food Guide rules, and Cookbook Gap Digest next.

## First Observable Slice

A single cohesive vertical slice establishes the multi-agent `agents/<family>/<agent>/` convention and the runnable `agents/dietitian/canadian-food-guide/` hello-world skeleton:

1. Create `agents/README.md`, `agents/dietitian/canadian-food-guide/pyproject.toml`, `agents/dietitian/canadian-food-guide/src/canadian_food_guide/{__init__,config,store,mcp_client,agent,cli}.py`, `agents/dietitian/canadian-food-guide/tests/`, `agents/dietitian/canadian-food-guide/Dockerfile`, `docker/compose/agents.yml`, and `.gitignore` entries.
2. Run `uv --directory agents/dietitian/canadian-food-guide run pytest` and `uv --directory agents/dietitian/canadian-food-guide run ruff check` verifying config validation (including optional vs. required `HEARTH_SECRET` and flat `dietitian.canadian-food-guide` default) & secret redaction, real DuckDB file creation/idempotent bootstrap/read-back, Strands `Agent` construction with a local tool and offline stub model, Streamable HTTP MCP client header wiring + mock HTTP probe (`200`, `401`, `400`, unreachable), and `dietitian-cfg hello` CLI exit `0`.
3. Validate `docker compose -f docker/compose/infrastructure.yml -f docker/compose/apps.yml -f docker/compose/agents.yml --profile agents config` parses cleanly without affecting default `api`/`pwa` compose startup.

## Persistence and Side Effects

- **Private Per-Agent DuckDB Store:** `agents/dietitian/canadian-food-guide/` owns `DIETITIAN_DB_PATH` exclusively (mounted to dedicated Docker volume `dietitian_canadian_food_guide_data:/data` in `docker/compose/agents.yml`). Sibling dietitians and future peer agents (such as `agents/grocery-specials/<source>/`) mount their own separate volumes. No connection string or credentials for WFS PostgreSQL are ever passed to agent containers.
- **Zero Household Side Effects in Scaffold:** This hello-world scaffold never invokes mutating `/mcp` tools (`set_suggestions` / `remove_suggestions`).

## Compatibility, Rollout and Reversal

- **Additive & Opt-In:** `agents/` and `docker/compose/agents.yml` (gated behind Compose `profiles: [agents]`, with `restart: "no"` on the one-shot `dietitian-canadian-food-guide` service so `--profile agents up` does not restart-loop) are purely additive. Existing `task up`, `task verify`, `api/`, and `pwa/` workflows remain untouched.
- **Reversal:** Removing `agents/` and `docker/compose/agents.yml` leaves the rest of the repository unchanged.

## Operational Diagnosis

- `DietitianConfig` masks `hearth_secret` in `__repr__` and error output so startup failures never expose credentials.
- `dietitian-cfg hello` emits a structured summary containing `agent_id`, `db_path`, `db_ok`, `mcp_checked`, and `discovered_tools` (when `--check-mcp` is used) to distinguish config errors, DuckDB path/permission issues, MCP network errors, and `401`/`400` rejections.

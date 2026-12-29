# Proposal

## Why

**Priority tier:** `P1 Should-Have`

Before building nutritional reasoning for the household's first autonomous assistant—and expanding to sibling dietitians (such as Mediterranean or custom guides) and peer household agents such as a local grocery-specials scout (`agents/grocery-specials/<source>/`)—the repository needs a clean, runnable top-level home (`agents/<family>/<agent>/`) and a minimal "hello world" skeleton for the Canadian Food Guide Dietitian Agent (`agents/dietitian/canadian-food-guide/`). Grounded in `docs/design/creative-direction-north-star.md` (*Carry the work, preserve choice*), establishing an isolated multi-agent runtime boundary now ensures every peer agent communicates strictly through the household's `/mcp` Agent BFF without coupling to `api/` internals, sharing databases across agents, or adding clinical diet-tracking UI to `pwa/`.

Today, the repository contains `./api` (`.NET 11` backend) and `./pwa` (Next.js 15 frontend), with no top-level `./agents/` runtime directory, no Strands Agents SDK project skeleton, no private DuckDB storage bootstrap, and no opt-in container wiring on `wfs-internal`.

## Outcome and Scope

Success is established when:

1. Top-level `agents/` exists with `agents/README.md` documenting shared WFS multi-agent peer conventions under `agents/<family>/<agent>/` (`WFS_MCP_URL` targeting the pure `/mcp` Agent BFF, `HEARTH_SECRET`, distinct per-agent flat `X-Agent-Id` identities such as `dietitian.canadian-food-guide` or `grocery-specials.<source>`, `boost`/`show`/`hide` TTL overlay composition, and `wfs-internal` networking—without dictating any shared programming language or shared database across leaf agents).
2. `agents/dietitian/canadian-food-guide/` provides a runnable Python (`uv`) "hello world" agent skeleton using the **Strands Agents SDK** and its own private **DuckDB** store:
   - Loads and validates runtime configuration from environment variables (`WFS_MCP_URL`, `HEARTH_SECRET` optional for offline `hello` and required fast-fail for `--check-mcp`, `WFS_AGENT_ID` defaulting to `dietitian.canadian-food-guide`, `DIETITIAN_DB_PATH`, and model/dry-run settings) with actionable startup errors and zero secret logging.
   - Initializes and verifies its private DuckDB database file (creating a minimal bootstrap/heartbeat metadata table and proving read/write round-trip).
   - Instantiates a minimal Strands agent (using an explicit local/stub model offline so no cloud credentials are required) wired to a Streamable HTTP `MCPClient` (passing `X-Hearth-Secret` and `X-Agent-Id`) and provides a deterministic `dietitian-cfg hello [--check-mcp]` CLI mode that executes cleanly offline (in unit tests with stubbed MCP/model boundaries) and can smoke-test tool discovery against the live `/mcp` endpoint without mutating household state.
3. `agents/dietitian/canadian-food-guide/Dockerfile` builds a standalone slim container image and `docker/compose/agents.yml` wires an opt-in `dietitian-canadian-food-guide` service (via Compose profile `agents`, `restart: "no"` for the one-shot `hello` entrypoint, mounting a dedicated `dietitian_canadian_food_guide_data` volume on `wfs-internal`), ready for sibling dietitians and future peer agent services alongside it without altering existing `api` or `pwa` containers.

### Resolved Domain & Boundary Decisions (Governing This Scaffold & Follow-Up Dietitian Behavior)

- **Pure `/mcp` Agent BFF communication:** Agents talk exclusively to `/mcp` over Streamable HTTP (no REST `/api/suggestions` or direct WFS PostgreSQL connection).
- **100% agent-owned Food Guide & Dietary Charter:** All food-guide targets, dietary rubrics, ingredient exclusions, and non-supper baseline assumptions live privately inside `agents/dietitian/canadian-food-guide/` (config + DuckDB), never inside WFS tables or PWA settings.
- **Deterministic 2-step DuckDB cookbook mirror (outside LLM context):** Follow-up cookbook ingestion calls `/mcp` `list_recipe_manifest(updatedSince?)` + batch `get_recipes(recipeIds)` directly over MCP JSON-RPC in Python—storing canonical Schema.org v3 `recipe.json` documents (`recipeYield`, `HowToSupply` quantities/packages, `HowToStep`, `suitableForDiet`, `NutritionInformation`) plus household `focuses`, `mealTypes`, `rating`, `notes`, and rotation flags in DuckDB without passing full catalog JSON through an LLM prompt.
- **Gentle weekly Discovery shaping (`boost` / `show` / `hide`) & backoff memory:** Follow-up curation uses `/mcp` `set_suggestions` (`boost` to prioritize and lift cooked cooldown, `show` to lift cooldown into normal order, `hide` to gently snooze overrepresented categories like pasta for the week while respecting `RotationHumanOff`), tracks `times_boosted_without_selection` privately in DuckDB (so WFS never records negative family pass votes), enforces a minimum Discovery deck floor (never hiding Discovery sparse when a food group lacks recipes), and emits a **Cookbook Gap Digest** via the `dietitian-cfg` CLI / structured logs.
- **Multi-agent peer coexistence:** Each leaf agent (e.g., `agents/dietitian/mediterranean/` or `agents/grocery-specials/<source>/` matching local supermarket flyer specials against the cookbook's Schema.org `HowToSupply` ingredients and weekly `groceryExtras`) lives in its own `agents/<family>/<agent>/` directory with its own `X-Agent-Id` and private store, composing automatically on `/mcp` where multi-agent `boost` consensus breaks priority ties.

### Explicit Deferrals

- **Dietitian domain behavior (Canadian Food Guide configuration, deterministic `list_recipe_manifest`/`get_recipes`/`get_meal_plans` ingestion into DuckDB, `boost`/`show`/`hide` Discovery rebalancing, deck-floor guardrails, Cookbook Gap Digest, and recurring scheduling):** Explicitly deferred to the follow-up Dietitian domain OpenSpec once this hello-world harness is verified.
- **WFS `/mcp` server implementation:** Already shipped in `api/` under the durable `agent-mcp-server` capability (`/mcp`). This scaffold validates its MCP client contract against a stubbed MCP boundary in offline unit tests and immediately supports live `--check-mcp` smoke testing against `api/`.
- **Sibling/peer agents (such as `agents/dietitian/mediterranean/` or `agents/grocery-specials/<source>/`) & shared Python libraries (`agents/shared/`):** Intentionally omitted here; each leaf agent under `agents/<family>/<agent>/` owns its own stack, dependencies, and private storage independently.

## What Changes

- Add top-level `agents/README.md` defining the repository-level boundary for standalone peer household agents (`agents/<family>/<agent>/`) talking exclusively to `/mcp`.
- Add `agents/dietitian/canadian-food-guide/` Python (`uv`) package skeleton using `strands-agents` and `duckdb` with configuration loading, private DuckDB bootstrap, Strands (local/stub model offline) + Streamable HTTP `MCPClient` hello-world wiring, `dietitian-cfg` CLI, `pytest` test suite, `ruff` config, and `Dockerfile`.
- Add opt-in `docker/compose/agents.yml` (profile `agents`, `restart: "no"`) connecting `dietitian-canadian-food-guide` to `wfs-internal` (`http://api:9001/mcp`) with a dedicated `dietitian_canadian_food_guide_data` volume.
- Add Python/DuckDB ignore patterns (`agents/**/.venv/`, `*.duckdb`, `*.duckdb.wal`, `.pytest_cache/`, `**/__pycache__/`) to `.gitignore`.

## Capabilities

### New Capabilities

- `dietitian-agent`: Standalone Strands Agents SDK runtime harness, multi-agent `agents/<family>/<agent>/` boundary documentation, and private DuckDB bootstrap under `agents/dietitian/canadian-food-guide/`, including configuration validation, Streamable HTTP `/mcp` client connectivity, `dietitian-cfg hello` CLI invocation, and opt-in container packaging.

### Modified Capabilities

None.

## Impact

- **Agents (`agents/`):** New top-level directory (`agents/README.md`, `agents/dietitian/canadian-food-guide/**`).
- **Docker & Git hygiene:** New opt-in `docker/compose/agents.yml` and `.gitignore` additions; zero changes to `api/`, `pwa/`, `specs/openapi/`, or `docker/compose/apps.yml`.

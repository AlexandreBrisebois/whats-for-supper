# dietitian-agent Specification

## Purpose

Provide the multi-agent `agents/<family>/<agent>/` boundary convention and an isolated, runnable hello-world runtime harness for the Canadian Food Guide Dietitian Agent—including validated configuration, a private local DuckDB bootstrap, Streamable HTTP `/mcp` client wiring, and opt-in container packaging—so sibling dietitians and peer household agents build on a verified boundary without coupling to API or PWA internals.

## ADDED Requirements

### Requirement: Document the shared multi-agent MCP boundary without coupling peer agent stacks

The repository SHALL provide top-level `agents/README.md` defining the external contract shared by all standalone household agents under `agents/<family>/<agent>/`—Streamable HTTP `/mcp` connectivity (`WFS_MCP_URL`), `X-Hearth-Secret` authentication, flat `<family>.<agent>` `X-Agent-Id` ownership, `wfs-internal` networking, and private per-agent storage—without requiring a shared language, library, or database.

#### Scenario: New peer or sibling agent follows top-level boundary guide

- **WHEN** an author inspects `agents/README.md` to add a sibling dietitian (such as `agents/dietitian/mediterranean/`) or a peer agent family (such as `agents/grocery-specials/<source>/`) alongside `agents/dietitian/canadian-food-guide/`
- **THEN** the guide specifies the `/mcp` headers, flat `X-Agent-Id` naming (`^[A-Za-z0-9._-]+$`, max 64 chars, no `/`), `boost`/`show`/`hide` overlay collaboration model, and private per-agent storage rule without coupling to `agents/dietitian/canadian-food-guide/` internals or WFS PostgreSQL

### Requirement: Validate Dietitian Agent configuration at startup without leaking secrets

At startup, the agent SHALL load and validate `WFS_MCP_URL`, `HEARTH_SECRET`, `WFS_AGENT_ID` (defaulting to `dietitian.canadian-food-guide`), and `DIETITIAN_DB_PATH` from environment variables. Invalid URLs, `WFS_AGENT_ID` outside `^[A-Za-z0-9._-]{1,64}$`, or missing `HEARTH_SECRET` in live MCP mode (`--check-mcp`) SHALL fail fast with a non-zero exit without printing secret values.

#### Scenario: Valid offline configuration loads with defaults

- **WHEN** the agent starts in offline `hello` mode with a valid `WFS_MCP_URL` and `DIETITIAN_DB_PATH` while omitting `WFS_AGENT_ID` and `HEARTH_SECRET`
- **THEN** configuration loads with agent identity `dietitian.canadian-food-guide` and logs no secret values

#### Scenario: Missing secret fails fast in live MCP mode

- **WHEN** the agent starts with `--check-mcp` and `HEARTH_SECRET` is missing or blank
- **THEN** startup exits non-zero naming `HEARTH_SECRET` as required for live MCP mode

#### Scenario: Invalid configuration fails fast

- **WHEN** the agent starts with a malformed `WFS_MCP_URL` or invalid `WFS_AGENT_ID` (including `/`)
- **THEN** startup exits non-zero with a clear validation message naming the invalid setting and echoing no credentials

### Requirement: Bootstrap and verify the agent's private analytical store

On initialization, the agent SHALL create parent directories as needed, open its private local DuckDB database at `DIETITIAN_DB_PATH`, idempotently initialize a minimal agent metadata table, and confirm read/write health. Database state SHALL remain strictly private to `agents/dietitian/canadian-food-guide/` and SHALL NOT be shared with sibling agents or connect to WFS PostgreSQL.

#### Scenario: First-run store bootstrap

- **WHEN** `DIETITIAN_DB_PATH` points to a non-existent file inside a writable directory
- **THEN** initialization creates the database file, creates the bootstrap metadata table, records a heartbeat row, and verifies a read-back query succeeds

#### Scenario: Repeated initialization is idempotent

- **WHEN** the agent initializes twice against the same `DIETITIAN_DB_PATH`
- **THEN** the second run succeeds without schema errors or destructive table resets

### Requirement: Connect to WFS over Streamable HTTP MCP with household authentication

When invoking WFS tools, the Dietitian Agent SHALL connect exclusively over Streamable HTTP to `WFS_MCP_URL` (`/mcp`) and attach `X-Hearth-Secret` and `X-Agent-Id` headers on every request. The agent SHALL report unreachable endpoints or `401`/`400` rejections clearly without falling back to direct database or non-MCP REST access.

#### Scenario: Live MCP handshake discovers advertised BFF tools

- **WHEN** the agent runs its MCP connectivity check against a reachable authenticated `/mcp` endpoint
- **THEN** it sends `X-Hearth-Secret` and `X-Agent-Id` headers and reports the discovered `/mcp` tool names

#### Scenario: Unreachable, unauthorized, or invalid-agent-id MCP response

- **WHEN** `WFS_MCP_URL` refuses connection or returns `401` or `400`
- **THEN** the connectivity check exits non-zero with an actionable error distinguishing connection failure, `401` credential rejection, and `400` `X-Agent-Id` rejection

### Requirement: Execute a hello-world harness invocation via CLI

The agent SHALL provide a `dietitian-cfg` CLI entrypoint supporting a deterministic `hello` check that verifies configuration, private store bootstrap, and Strands agent harness construction using a local/stub model offline with zero cloud credentials, plus an opt-in `--check-mcp` flag for live `/mcp` tool discovery without mutating household state.

#### Scenario: Offline hello-world verification

- **WHEN** an operator or test suite runs `dietitian-cfg hello` without `--check-mcp`
- **THEN** the process validates config, bootstraps and verifies the private DuckDB store, instantiates the Strands agent harness with a local/stub model, outputs a structured hello status summary, and exits `0`

#### Scenario: Live MCP smoke check performs no household writes

- **WHEN** an operator runs `dietitian-cfg hello --check-mcp` against the live `/mcp` server with `HEARTH_SECRET`
- **THEN** the command lists advertised `/mcp` tools and exits `0` without calling `set_suggestions` or `remove_suggestions`

### Requirement: Package the Dietitian Agent as an opt-in container on the internal network

The repository SHALL provide a standalone container definition for `agents/dietitian/canadian-food-guide/` and an opt-in Compose service `dietitian-canadian-food-guide` (`profiles: [agents]`, `restart: "no"`) on `wfs-internal` targeting `http://api:9001/mcp` with a dedicated `dietitian_canadian_food_guide_data` volume, without altering `api` or `pwa` startup behavior.

#### Scenario: Default stack startup unaffected

- **WHEN** a developer runs the existing `api` and `pwa` Compose stack without opting into the `agents` profile
- **THEN** neither `api` nor `pwa` depends on the `dietitian-canadian-food-guide` container

# dietitian-agent Specification

## Purpose

Provide an isolated, runnable hello-world runtime harness for the What's For Supper Dietitian Agent—including validated configuration, a private local analytical store bootstrap, Streamable HTTP MCP client wiring, and opt-in container packaging—so future Dietitian capabilities build on a verified boundary without coupling to API or PWA internals.

## ADDED Requirements

### Requirement: Validate Dietitian Agent configuration at startup without leaking secrets

At startup, the Dietitian Agent SHALL load and validate its runtime configuration from environment variables (`WFS_MCP_URL`, `HEARTH_SECRET`, `WFS_AGENT_ID` defaulting to `dietitian`, and `DIETITIAN_DB_PATH`). Invalid URLs, malformed agent identifiers outside 1–64 trimmed ASCII identifier characters, or missing required credentials for live MCP mode SHALL fail fast with an actionable non-zero exit without printing secret values to stdout or stderr.

#### Scenario: Valid configuration loads with defaults

- **WHEN** the agent starts with a valid `WFS_MCP_URL`, `HEARTH_SECRET`, and `DIETITIAN_DB_PATH` while omitting `WFS_AGENT_ID`
- **THEN** configuration loads with agent identity `dietitian` and logs no secret values

#### Scenario: Invalid configuration fails fast

- **WHEN** the agent starts with a malformed `WFS_MCP_URL` or blank `WFS_AGENT_ID`
- **THEN** startup exits non-zero with a clear validation message naming the invalid setting and echoing no credentials

### Requirement: Bootstrap and verify the agent's private analytical store

On initialization, the Dietitian Agent SHALL create parent directories as needed, open its private local analytical database at `DIETITIAN_DB_PATH`, idempotently initialize a minimal agent metadata table, and confirm read/write health. Database state SHALL remain private to the Dietitian Agent and SHALL NOT connect to or mutate the WFS PostgreSQL database directly.

#### Scenario: First-run store bootstrap

- **WHEN** `DIETITIAN_DB_PATH` points to a non-existent file inside a writable directory
- **THEN** initialization creates the database file, creates the bootstrap metadata table, records a heartbeat row, and verifies a read-back query succeeds

#### Scenario: Repeated initialization is idempotent

- **WHEN** the agent initializes twice against the same `DIETITIAN_DB_PATH`
- **THEN** the second run succeeds without schema errors or destructive table resets

### Requirement: Connect to WFS over Streamable HTTP MCP with household authentication

When invoking WFS tools, the Dietitian Agent SHALL connect strictly over Streamable HTTP to `WFS_MCP_URL` and attach household authentication (`X-Hearth-Secret`) and `X-Agent-Id` headers on every request. The agent SHALL report unreachable endpoints or `401`/`400` rejections clearly without silently falling back to direct database access.

#### Scenario: Live MCP handshake discovers advertised tools

- **WHEN** the agent runs its MCP connectivity check against a reachable authenticated `/mcp` endpoint
- **THEN** it sends `X-Hearth-Secret` and `X-Agent-Id` headers and reports the list of discovered MCP tool names

#### Scenario: Unreachable or unauthorized MCP server

- **WHEN** `WFS_MCP_URL` refuses connection or returns `401`
- **THEN** the connectivity check exits non-zero with an actionable error distinguishing connection failure from authentication rejection

### Requirement: Execute a hello-world harness invocation via CLI

The Dietitian Agent SHALL provide a CLI entrypoint supporting a deterministic `hello` check that verifies configuration, private store bootstrap, and agent harness construction—running offline with an injected or local test boundary and supporting an opt-in `--check-mcp` flag for live `/mcp` tool discovery without mutating household suggestions.

#### Scenario: Offline hello-world verification

- **WHEN** an operator or test suite runs the CLI `hello` command without `--check-mcp`
- **THEN** the process validates config, bootstraps and verifies the private store, instantiates the agent harness, outputs a structured hello status summary, and exits `0`

#### Scenario: Live MCP smoke check performs no household writes

- **WHEN** an operator runs the CLI `hello --check-mcp` command against a live `/mcp` server
- **THEN** the command lists advertised MCP tools and exits `0` without calling any suggestion mutation tool

### Requirement: Package the Dietitian Agent as an opt-in container on the internal network

The repository SHALL provide a standalone container definition for `agents/dietitian/` and an opt-in Compose configuration that attaches the service to the `wfs-internal` network targeting `http://api:9001/mcp` with a dedicated persistent volume for its private database. Enabling or omitting the agent Compose profile SHALL NOT alter `api` or `pwa` startup behavior.

#### Scenario: Default stack startup unaffected

- **WHEN** a developer runs the existing `api` and `pwa` Compose stack without opting into the `agents` profile
- **THEN** neither `api` nor `pwa` depends on the Dietitian Agent container

# agent-mcp-server Specification

## Purpose

Provide an authenticated Model Context Protocol (MCP) server and universal `/api/suggestions` API so external automation agents can read household meal history, recipe ingredients, search results, and weekly household interest, and manage their own TTL-bounded recipe suggestions without altering household-facing API shapes.

## ADDED Requirements

### Requirement: Authenticate MCP and suggestions requests with household credentials and agent identity

Every request to `/mcp` and `/api/suggestions` SHALL require valid household authentication under `household-identity` and a non-blank `X-Agent-Id` request header (1–64 trimmed ASCII identifier characters). Missing or invalid household credentials SHALL return `401`. Missing, blank, or malformed `X-Agent-Id` SHALL return `400` without reading or mutating suggestions.

#### Scenario: Missing household credentials

- **WHEN** a client calls `/mcp` or `/api/suggestions` without `X-Hearth-Secret` or a valid household Bearer token
- **THEN** the server returns `401`

#### Scenario: Missing or blank agent identifier

- **WHEN** an authenticated request to `/mcp` or `/api/suggestions` omits `X-Agent-Id` or supplies only whitespace
- **THEN** the server returns `400` explaining that `X-Agent-Id` is required

#### Scenario: Authenticated agent request

- **WHEN** a request supplies valid household credentials and `X-Agent-Id: meal-planner`
- **THEN** authentication succeeds and operations execute under agent identity `meal-planner`

### Requirement: Expose Streamable HTTP MCP tools through an anti-corruption payload boundary

The API SHALL host a Streamable HTTP MCP endpoint at `/mcp` advertising read tools for meal plans, weekly household interest, recipe search, recipe detail with ingredients, and active agent suggestions, plus write tools to set and remove the caller's suggestions. Tool schemas and outputs SHALL use agent-scoped payload shapes decoupled from PWA response envelopes so agent payloads can evolve without altering household OpenAPI endpoints.

#### Scenario: Discover tools over MCP

- **WHEN** an authenticated MCP client initializes a session at `/mcp` and lists available tools
- **THEN** the server returns tool definitions for reading meal plans, reading historical interest, searching recipes, reading recipe ingredients, and listing, setting, and removing the caller's suggestions

#### Scenario: Household API contracts remain unchanged

- **WHEN** MCP tool payloads are served or pruned for agent consumption
- **THEN** `/api/schedule`, `/api/recipes`, and `/api/discovery` retain their existing OpenAPI schemas and response shapes

### Requirement: Read materialized weekly meal plans across requested date windows

The MCP meal-plan read tool SHALL return materialized weekly plans and dated supper entries across a requested week range or bounded week count anchored to `DeploymentCalendar`. Returned day entries SHALL distinguish planned, locked, cooked, prepared-ahead, hosting, and non-cooking states along with assigned dishes and recipe identifiers. Out-of-range windows exceeding 52 weeks SHALL be rejected as invalid tool arguments.

#### Scenario: Read historical and upcoming weeks

- **WHEN** an authenticated agent requests meal plans covering the past 4 weeks through next week
- **THEN** the tool returns each canonical Monday week status and its dated supper entries, including dish recipe IDs, names, roles, and cooked or non-cooking states

#### Scenario: Reject unbounded lookback

- **WHEN** an agent requests more than 52 weeks in a single meal-plan read
- **THEN** the tool returns an invalid-argument error rather than scanning unbounded history

### Requirement: Read weekly household interest signals via MCP

The MCP historical-interest read tool SHALL expose the active `weekly-household-interest` snapshot under `DeploymentCalendar`, including the lookback window in weeks, current ordering generation, and qualifying unselected positive week counts by recipe identity. It SHALL NOT expose individual member identities, live open-round votes, or negative pass counts.

#### Scenario: Qualifying historical interest exists

- **WHEN** an authenticated agent reads weekly household interest and two recipes have qualifying unselected positive weeks inside the configured window
- **THEN** the tool returns those recipe IDs, their qualifying week counts, the configured week window, and no member attribution

#### Scenario: Active voting-open week excluded

- **WHEN** a planning week is currently `VotingOpen`
- **THEN** its live votes are omitted from the historical-interest tool output consistent with `weekly-household-interest`

### Requirement: Search recipes and read structured recipe ingredients via MCP

The MCP server SHALL allow agents to search eligible ready, undeleted household recipes using text queries and supported discovery filters, and to read a recipe's metadata and structured ingredient lines (including quantities, units, preparation notes, and optional target-serving projections for 2, 4, or 6 portions). Soft-deleted or nonexistent recipes SHALL return a not-found tool result.

#### Scenario: Search recipes by query and filters

- **WHEN** an authenticated agent invokes recipe search with a text query or supported filter such as cuisine, meal type, vegetarian, quick, or Go-To
- **THEN** the tool returns matching ready, undeleted recipe summaries and identifiers

#### Scenario: Read recipe ingredients

- **WHEN** an authenticated agent requests recipe detail for an available ready recipe
- **THEN** the tool returns the recipe metadata and structured ingredient list, scaled when a supported target serving count is supplied

#### Scenario: Deleted or unknown recipe

- **WHEN** an authenticated agent requests recipe detail for a soft-deleted or unknown recipe ID
- **THEN** the tool reports that the recipe was not found

### Requirement: Persist TTL-bounded agent suggestions via OpenAPI and MCP

Both `PUT /api/suggestions` (published in `specs/openapi.yaml`) and the MCP `set_suggestions` tool SHALL upsert suggestions owned by the caller's `X-Agent-Id` for existing, ready, undeleted recipes. Each item SHALL persist an integer `priority` (lower values rank higher) and a future `expiresAt` timestamp derived from an explicit TTL or `expiresAt`, defaulting to 7 days from server `IClock` UTC now when omitted. Unknown, unready, deleted, or non-positive TTL inputs SHALL return `400`.

#### Scenario: Propose suggestions with default and explicit TTL

- **WHEN** agent `meal-planner` submits two ready recipe IDs—one with a 3-day TTL and priority `1`, one with default TTL and priority `2`
- **THEN** both rows are stored under `meal-planner` with `expiresAt` set to `+3 days` and `+7 days` from server UTC now respectively, and repeated upsert for the same `(agentId, recipeId)` updates priority and `expiresAt` idempotently

#### Scenario: Reject unknown or deleted recipe suggestion

- **WHEN** an agent submits a suggestion referencing a nonexistent, unready, or soft-deleted recipe ID
- **THEN** the server rejects the request with `400` and commits no partial suggestion updates from that call

#### Scenario: Expired suggestions stop participating automatically

- **WHEN** server UTC time reaches or passes a suggestion's `expiresAt`
- **THEN** the suggestion is omitted from active `/api/suggestions` and MCP reads and contributes no boost to Quick Find, Discovery, Explore, or Search

### Requirement: Isolate suggestion listing and removal to the owning agent

`GET /api/suggestions`, `DELETE /api/suggestions/{recipeId}`, `DELETE /api/suggestions`, and the corresponding MCP list/remove tools SHALL scope reads and deletions strictly to the caller's `X-Agent-Id`. Removing suggestions for one agent SHALL preserve suggestions owned by other agents. Deleting a recipe permanently SHALL cascade-remove its stored suggestion rows.

#### Scenario: Agent lists and removes only its own suggestions

- **WHEN** `agent-a` and `agent-b` both hold active suggestions and `agent-a` calls `DELETE /api/suggestions` (or removes a recipe ID)
- **THEN** `agent-a` suggestions are removed while `agent-b` active suggestions remain intact and active in ranking

#### Scenario: Cross-agent recipe tie resolution

- **WHEN** multiple agents hold active non-expired suggestions for distinct eligible recipes
- **THEN** active suggestions rank by each recipe's best (lowest) active `priority` ascending, earliest `createdAt` ascending, and recipe ID ascending

### Requirement: Invalidate live suggestions and clear transient rows on demo reset

Whenever an agent creates, updates, or removes active suggestions, the server SHALL publish household suggestion invalidation (`suggestions_invalidated` across weeks) and advance the active Explore/Search ordering generation so connected clients reconcile without manual reload. Restoring or resetting a Demo Mode household SHALL clear all `agent_suggestions` rows as transient activity.

#### Scenario: Suggestion write triggers live invalidation and generation change

- **WHEN** an agent adds or removes an active suggestion
- **THEN** the server emits suggestion invalidation and returns an updated `historyGeneration` on subsequent Explore/browse reads

#### Scenario: Demo reset clears agent suggestions

- **WHEN** Demo Mode executes transient activity clearing during baseline restore
- **THEN** all stored `agent_suggestions` rows are removed

### Requirement: Keep agent suggestions indistinguishable in household API shapes

Household endpoints consuming active agent suggestions (`/api/schedule/fill-the-gap`, `/api/discovery`, `/api/recipes`, and `/api/recipes/search`) SHALL retain their existing wire schemas and SHALL NOT emit `agentId`, suggestion TTL, priority, or any agent-origin flag to end-user clients.

#### Scenario: Household client reads boosted surfaces

- **WHEN** active agent suggestions rank first in Quick Find, Discovery, Explore, or Search responses
- **THEN** the returned JSON payloads match existing schemas identically with no field distinguishing agent-suggested recipes from organically ranked recipes

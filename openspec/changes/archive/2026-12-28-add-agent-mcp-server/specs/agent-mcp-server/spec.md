# agent-mcp-server Specification

## Purpose

Provide an authenticated Model Context Protocol (MCP) Agent Backend-for-Frontend (BFF) so peer household agents can sync cookbook metadata and Schema.org v3 recipes, read meal-plan portions, extras, and interest signals, and apply TTL-bounded `boost`, `show`, and `hide` overlays without altering household-facing OpenAPI contracts.

## ADDED Requirements

### Requirement: Authenticate MCP requests with household credentials and agent identity

Every request to `/mcp` SHALL require valid household authentication under `household-identity` and a non-blank `X-Agent-Id` request header (1–64 trimmed ASCII identifier characters matching `^[A-Za-z0-9._-]+$`). Missing or invalid household credentials SHALL return `401`. Missing, blank, or malformed `X-Agent-Id` SHALL return `400` without reading or mutating state.

#### Scenario: Missing household credentials

- **WHEN** a client calls `/mcp` without `X-Hearth-Secret` or a valid household Bearer token
- **THEN** the server returns `401`

#### Scenario: Missing or malformed agent identifier

- **WHEN** an authenticated request to `/mcp` omits `X-Agent-Id`, supplies whitespace, or exceeds 64 allowed characters
- **THEN** the server returns `400` explaining that a valid `X-Agent-Id` is required

#### Scenario: Authenticated peer agent request

- **WHEN** a request supplies valid household credentials and `X-Agent-Id: dietitian` (or `X-Agent-Id: grocery-specials`)
- **THEN** authentication succeeds and tool operations execute strictly under that agent identity

### Requirement: Expose Streamable HTTP MCP tools through an anti-corruption payload boundary

The API SHALL host a Streamable HTTP MCP endpoint at `/mcp` as the dedicated Agent BFF advertising read tools for cookbook manifest sync, batch Schema.org v3 recipe reads, recipe search, multi-week meal plans, weekly household interest, and the caller's active directives, plus write tools to set and remove directives, without adding agent-only routes or fields to household OpenAPI endpoints.

#### Scenario: Discover tools over MCP

- **WHEN** an authenticated MCP client initializes a session at `/mcp` and lists available tools
- **THEN** the server returns tool definitions for `list_recipe_manifest`, `get_recipes`, `search_recipes`, `get_meal_plans`, `get_historical_interest`, `list_my_suggestions`, `set_suggestions`, and `remove_suggestions`

#### Scenario: Household OpenAPI contracts remain untouched

- **WHEN** `/mcp` tools serve or evolve agent-tailored payloads
- **THEN** `/api/schedule`, `/api/recipes`, and `/api/discovery` retain their existing OpenAPI schemas and response shapes with zero added endpoints

### Requirement: Sync cookbook metadata incrementally via recipe manifest

The MCP `list_recipe_manifest` tool SHALL return lightweight metadata for ready household recipes—including `id`, `updatedAt`, `isDiscoverable`, `cookedSuppressed`, `rotationHumanOff`, `supperSuitable`, `rating`, and `lastCookedDate`—and, when an optional `updatedSince` timestamp is supplied, SHALL return only recipes updated or soft-deleted/physically deleted after `updatedSince`.

#### Scenario: Initial full cookbook manifest read

- **WHEN** an agent calls `list_recipe_manifest` without `updatedSince`
- **THEN** the tool returns metadata entries for all ready, undeleted recipes in a single response without full ingredient payloads

#### Scenario: Incremental delta and deletion detection

- **WHEN** an agent calls `list_recipe_manifest` with `updatedSince` after one recipe's cooldown flag changed and another recipe was deleted
- **THEN** the tool returns the updated recipe's current metadata and reports the deleted recipe identifier so the agent's local store prunes it

### Requirement: Read batch recipes as canonical Schema.org v3 documents with household metadata

The MCP `get_recipes` tool SHALL accept a batch of 1 to 50 recipe IDs and return each ready, undeleted recipe's canonical Schema.org v3 `Recipe` JSON document projected from PostgreSQL without disk reads, wrapped with household metadata (`id`, `updatedAt`, `focuses`, `mealTypes`, `rating`, `notes`, `lastCookedDate`, and rotation eligibility flags), plus ad-hoc text/filter queries via `search_recipes`.

#### Scenario: Batch hydrate canonical Schema.org v3 recipes

- **WHEN** an agent calls `get_recipes` with three ready recipe IDs
- **THEN** each entry includes household `focuses`, `mealTypes`, `rating`, and `notes` alongside its Schema.org v3 document containing `recipeYield`, structured `HowToSupply` quantities and packages, `HowToStep` instructions, `suitableForDiet`, and any captured `NutritionInformation`

#### Scenario: Deleted, unknown, or oversized batch request

- **WHEN** `get_recipes` is called with soft-deleted or unknown IDs, or with more than 50 IDs
- **THEN** unknown or deleted IDs are reported as not found without failing valid siblings, and batches exceeding 50 IDs return an invalid-argument error

### Requirement: Read materialized weekly meal plans with portions, non-cooking kinds, and grocery extras

The MCP `get_meal_plans` tool SHALL return `DeploymentCalendar` `today`, household `usualServings`, materialized weekly statuses, weekly `groceryExtras`, and dated supper entries across a requested week-offset range up to 52 weeks. Each dated entry SHALL report status, `effectiveServings`, `isHosting`, `nonCookingKind`, `nonCookingLabel`, and assigned `main`/`side` dishes.

#### Scenario: Read historical and upcoming weeks with portions and extras

- **WHEN** an authenticated agent requests meal plans from `-4` through `+1` week offsets
- **THEN** the response includes `today`, `usualServings`, each week's `groceryExtras` (`name`, `section`, `checked`), and each day's `effectiveServings`, `isHosting`, `nonCookingKind` (such as leftovers vs. takeout), `nonCookingLabel`, and `main`/`side` dish identifiers

#### Scenario: Reject unbounded lookback

- **WHEN** an agent requests a window spanning more than 52 weeks
- **THEN** the tool returns an invalid-argument error rather than scanning unbounded history

### Requirement: Read weekly household interest and anonymous current-round matches via MCP

The MCP `get_historical_interest` tool SHALL return the active `weekly-household-interest` lookback window, ordering generation, qualifying unselected positive week counts (`H`) by recipe ID, and member-anonymous `currentRoundMatchedRecipeIds` that have reached match consensus in an open voting round. It SHALL NOT expose member identities, individual open votes, or negative pass counts.

#### Scenario: Historical interest and active-round matches exist

- **WHEN** two recipes have qualifying historical unselected weeks and a third recipe has reached `requiredLikes` in the current open round
- **THEN** the tool returns the historical counts, the matched recipe ID in `currentRoundMatchedRecipeIds`, and zero member attribution or individual vote rows

### Requirement: Persist TTL-bounded boost, show, and hide directives via MCP

The MCP `set_suggestions` tool SHALL atomically upsert 1 to 100 directives owned by `X-Agent-Id` for existing, ready, undeleted recipes, storing `intent` (`boost`, `show`, or `hide`), integer `priority` (required for `boost`, omitted for `show`/`hide`), and `expiresAt` (defaulting to 7 days from server `IClock` UTC now). Non-positive TTLs or unknown/deleted/unready recipes SHALL fail atomically.

#### Scenario: Upsert boost, show, and hide directives with TTL

- **WHEN** agent `dietitian` submits a `boost` with priority `1` and 3-day TTL, a `show` with default TTL, and a `hide` with default TTL
- **THEN** all three rows persist under `dietitian` with `+3d` and `+7d` `expiresAt` timestamps respectively, and expired rows (`expiresAt <= now`) automatically stop participating on read

#### Scenario: Atomic rollback on invalid item

- **WHEN** a batch contains an unknown, unready, soft-deleted, or missing-priority `boost` item
- **THEN** the tool rejects the call with an invalid-argument error and commits zero partial updates

### Requirement: Preserve human rotation precedence and non-mutation of recipe rows

Agent directives SHALL operate strictly as a read-time overlay without mutating `recipes.is_discoverable`, `recipes.rotation_human_off`, or `recipes.cooked_suppressed`. `set_suggestions` SHALL reject `boost` or `show` for recipes with `RotationHumanOff` or non-supper suitability, and explicit human enabling of Discovery (`isDiscoverable: true`) SHALL immediately clear active `hide` rows for that recipe.

#### Scenario: Reject boost or show on Human-off or dessert recipe

- **WHEN** an agent submits `boost` or `show` for a recipe with `RotationHumanOff = true` or `!RecipeRotation.Suitable`
- **THEN** the server rejects the batch without overriding human exclusion or supper suitability

#### Scenario: Human turning Discovery ON clears active agent hide

- **WHEN** an agent holds an active `hide` on recipe A and a household member sets `isDiscoverable: true` on recipe A in the PWA
- **THEN** active `hide` rows for recipe A are deleted immediately and `recipes` columns remain human-owned across nightly Dreaming passes

### Requirement: Isolate directive listing and removal to the owning agent and compose multi-agent intents

`list_my_suggestions` and `remove_suggestions` SHALL scope reads and deletions strictly to `X-Agent-Id`. Across multiple agents with active directives, effective recipe intent SHALL resolve by precedence `boost` over `show` over `hide`, and `boost` ranking SHALL order by best (lowest) `priority` ascending, distinct boosting-agent count descending, earliest `createdAt` ascending, and recipe ID ascending.

#### Scenario: Multi-agent agreement breaks priority ties

- **WHEN** `dietitian` and `grocery-specials` both hold active priority-`2` `boost` rows on Salmon while only `dietitian` holds a priority-`2` `boost` on Cod
- **THEN** Salmon ranks ahead of Cod, and `grocery-specials` removing its suggestions leaves `dietitian` rows intact

#### Scenario: Cross-agent boost overrides peer hide

- **WHEN** `agent-a` holds an active `hide` on recipe X while `agent-b` holds an active `boost` (or `show`) on eligible supper recipe X
- **THEN** `boost` (or `show`) takes precedence while active

### Requirement: Invalidate live suggestions and clear transient rows on demo reset

Whenever active directives change (via `set_suggestions`, `remove_suggestions`, or human-ON `hide` clearing), the server SHALL publish `suggestions_invalidated` and advance the active Explore/Search ordering generation. Restoring or resetting a Demo Mode household SHALL clear all `agent_suggestions` rows as transient activity.

#### Scenario: Directive write triggers live invalidation and Demo reset clears rows

- **WHEN** an agent updates directives and later Demo Mode resets transient activity
- **THEN** the directive write emits `suggestions_invalidated` and rotates `historyGeneration`, and the Demo reset deletes all `agent_suggestions` rows

### Requirement: Keep agent curation indistinguishable in household API shapes

Household endpoints consuming active agent directives (`/api/schedule/fill-the-gap`, `/api/discovery`, `/api/recipes`, and `/api/recipes/search`) SHALL retain their existing wire schemas and SHALL NOT emit `agentId`, directive `intent`, TTL, priority, or any agent-origin flag to end-user clients.

#### Scenario: Household client reads shaped surfaces

- **WHEN** active `boost`, `show`, and `hide` directives shape Discovery, Suggestions, Explore, or Search responses
- **THEN** returned JSON payloads match existing OpenAPI schemas identically with zero agent-attribution fields

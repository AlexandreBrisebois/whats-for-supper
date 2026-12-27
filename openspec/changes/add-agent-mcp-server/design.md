# Design

## Context and Existing Ownership

Refer to `proposal.md` for motivation and scope, and `specs/` deltas for normative behavior.

### Observed Source Owners & Seams

- **Authentication & Request Identity:** `api/src/RecipeApi/Program.cs` enforces a global `RequireAuthenticatedUser()` `AuthorizeFilter` backed by `api/src/RecipeApi/Infrastructure/HearthAuthenticationHandler.cs` (`X-Hearth-Secret` or HMAC Bearer token). Member identity uses `FamilyMemberIdModelBinder` (`X-Family-Member-Id`); agent identity (`X-Agent-Id`) does not exist yet.
- **Database Schema & Persistence:** Desired schema fragments live in `api/database/schema.d/` and transition fragments in `api/database/compatibility.d/`, bundled into `api/database/schema.sql` and `api/database/compatibility.sql` via `task db:bundle` (`psqldef`), with EF Core mappings in `api/src/RecipeApi/Data/RecipeDbContext.cs`.
- **Historical & Current Meal Plans:** `api/src/RecipeApi/Services/Schedule/ScheduleReadService.cs` reads materialized `WeeklyPlans`, `CalendarEvents`, `SupperDishes`, and `HostingOccasions` for a single `weekOffset` under `DeploymentCalendar` and `IClock`.
- **Weekly Household Interest & Ordering Generation:** `api/src/RecipeApi/Services/Schedule/HistoricalInterestService.cs` captures `HistoricalInterestSnapshot(Generation, Weeks, Counts)` inside `VotingBoundary.BeginAsync`, computing a SHA-256 `Generation` fingerprint consumed by `RecipeQueryService` and `RecipeSearchBrowseService` to reject stale pagination (`409` via `RecipeSearchContinuationExpiredException`).
- **Four Suggestion & Exploration Ranking Seams:**
  1. **Quick Find (`GET /api/schedule/fill-the-gap`):** `api/src/RecipeApi/Services/Schedule/ScheduleGapFillService.cs` fills up to 5 `ScheduleRecipeDto` items across 3 tiers (live `RecipeMatches >= requiredLikes`, `HistoricalInterestService`, `DiscoveryRecipes` fallback), excluding `assignedIds` in the target week, `!IsReady`, and `CookedSuppressed`.
  2. **Discovery (`GET /api/discovery`):** `api/src/RecipeApi/Services/Family/DiscoveryService.cs` filters `EligibleQueue` (unvoted by member, not in `SupperDishes` for current week or active `VotingOpen` week) and orders by `VoteCount` desc, `LastCookedDate` asc, `history.OrderKey` desc, `Id` asc.
  3. **Library Explore (`GET /api/recipes?order=explore`):** `api/src/RecipeApi/Services/Recipes/RecipeQueryService.cs` orders ready, undeleted recipes by `LastCookedDate == null ? 0 : 1`, `LastCookedDate` asc, `history.OrderKey` desc, `CreatedAt` desc, `Id` asc.
  4. **Search Browse / Smart Sort (`POST /api/recipes/search`):** `api/src/RecipeApi/Services/Search/RecipeSearchBrowseService.cs` (`RankedBrowseRows`) already computes the `blocked` calendar guard (`SupperDishes` with `Date >= today` and `Planned | Locked | AwaitingConsensus`, or `Cooked` in the selected week) to suppress `IsPromotionEligible` on scheduled meals while keeping them in results.
- **Live Invalidation & Demo Reset:** `IScheduleEventPublisher.PublishAllSuggestionsInvalidatedAsync()` (`api/src/RecipeApi/Infrastructure/SseEventPublisher.cs`) broadcasts `suggestions_invalidated` across open PWA sessions. `api/src/RecipeApi/Services/Processors/ManagementProcessor.cs` and `api/src/RecipeApi/Services/Management/DemoManagementService.cs` own Demo Mode transient activity clearing.

## Decisions and Tradeoffs

### 1. Hosting & Transport for the MCP Server

- **Option A — Embedded Streamable HTTP (`/mcp`) inside `RecipeApi`** (`ModelContextProtocol.AspNetCore`): Runs in the existing ASP.NET Core pipeline, shares `HearthAuthenticationHandler`, `RecipeDbContext`, `DeploymentCalendar`, `IClock`, and `IScheduleEventPublisher` in-process, and adds zero containers to `docker/`.
- **Option B — Standalone sidecar MCP process (`stdio` or HTTP) calling `RecipeApi` over REST:** Isolates MCP SDK dependencies from `RecipeApi`, but requires inventing public REST endpoints for historical interest and multi-week agent reads, adds an HTTP serialization hop, and introduces a second container/process to deploy and monitor.
- **Strong Recommendation: Option A.** Validated against the North Star and engineering posture: single runtime owner, zero network/deployment sprawl, direct access to `VotingBoundary` and `DeploymentCalendar`, and local `stdio`-only desktop clients can still connect through standard HTTP-to-stdio MCP bridges if ever needed.

### 2. Cross-Module Boundary for Suggestion Ranking (`Design-It-Twice`)

- **Shape A — Scattered EF `DbSet<AgentSuggestion>` joins in each ranking service:** Each of `ScheduleGapFillService`, `DiscoveryService`, `RecipeQueryService`, and `RecipeSearchBrowseService` queries `db.AgentSuggestions.Where(s => s.ExpiresAt > clock.UtcNow)` directly, aggregates `MIN(priority)` and `MIN(created_at)` across agents, and duplicates the `blocked` calendar-guard check and `historyGeneration` hashing.
- **Shape B — Cohesive `AgentSuggestionService` + immutable `AgentSuggestionSnapshot` (`Design-It-Twice` winner):**
  ```csharp
  public sealed record RankedAgentSuggestion(Guid RecipeId, int BestPriority, DateTimeOffset EarliestCreatedAt);

  public sealed record AgentSuggestionSnapshot(
      string Fingerprint,
      IReadOnlyList<RankedAgentSuggestion> Ordered,
      IReadOnlyDictionary<Guid, int> RankIndex)
  {
      public Expression<Func<T, int>> OrderKey<T>(IReadOnlySet<Guid>? excludedIds = null);
  }
  ```
  `AgentSuggestionService` owns CRUD (`ListForAgentAsync`, `SetForAgentAsync`, `RemoveForAgentAsync`, `ClearAllTransientAsync`) plus `CaptureActiveSnapshotAsync(CancellationToken)`—mirroring `HistoricalInterestService.CaptureAsync`. A small shared helper `CalendarPromotionGuard.BlockedRecipeIdsQuery(RecipeDbContext, DateOnly today, DateOnly monday, DateOnly sunday)` extracts the existing `blocked` query from `RecipeSearchBrowseService` so both `RecipeQueryService` (`order=explore`), `RecipeSearchBrowseService`, and `DiscoveryService` (for upcoming planned suggestions) reuse one authoritative definition of "planned / calendar-blocked".
- **Strong Recommendation: Shape B.** Keeps TTL filtering, cross-agent `MIN(priority)` aggregation, deterministic tie-breaking, and fingerprint computation in one owner (`AgentSuggestionService`) while giving all four ranking callers a uniform, testable snapshot boundary.

### 3. MCP Payload Boundary (Anti-Corruption Layer) vs. Direct OpenAPI DTO Reuse

- **Option A — Return existing PWA DTOs (`ScheduleDays`, `RecipeDto`, `RecipeSearchResponseDto`) verbatim from MCP tools:** Zero mapping code initially, but leaks UI-only fields (`groceryState`, `presentationEpoch`, `heroImageUrl`, pagination wrappers) into agent context windows and couples future PWA contract refinements to agent prompts.
- **Option B — Dedicated MCP ACL record types under `api/src/RecipeApi/Mcp/Models/` mapped from existing services:** Start as direct projections of `ScheduleReadService`, `HistoricalInterestService`, `RecipeSearchService`, `RecipeQueryService` / `IngredientProjectionService`, and `AgentSuggestionService`, and prune/reshape fields freely as agent needs sharpen without touching `specs/openapi/` or PWA DTOs.
- **Strong Recommendation: Option B.** Enforces a clean anti-corruption boundary with negligible mapping code while honoring the universal OpenAPI contract on `/api/suggestions`.

### 4. Agent Authentication & `X-Agent-Id` Validation

- Reuse the existing ASP.NET Core authorization policy (`HearthAuthenticationHandler`) on both `/mcp` (via `.MapMcp("/mcp").RequireAuthorization()`) and `SuggestionsController` (`/api/suggestions`).
- Bind and validate `X-Agent-Id` via an action/endpoint filter or model binder (`AgentIdResolver`): trim surrounding whitespace, require length `1..64` matching `^[A-Za-z0-9._-]+$`, and return `400` Problem/error JSON when missing or invalid. MCP tools read the validated agent ID from `IHttpContextAccessor` so agents cannot spoof another agent ID in tool arguments.

### 5. Testable Correctness Properties

- **Property 1 — Cross-agent isolation:** For any interleaved sequence of `PUT /api/suggestions` and `DELETE /api/suggestions` calls by distinct `agentId` values `A != B`, mutations by `A` never alter `ListForAgent(B)`. *(Integration & property-style randomized command-sequence test against `AgentSuggestionService`.)*
- **Property 2 — TTL & planned-cooldown monotonicity:** Advancing `FakeClock` to `>= expiresAt` or assigning a suggested recipe to a `Planned` supper on `>= today` immediately removes the recipe from `FillTheGapAsync` and `GetRecipesForDiscoveryAsync` and removes its leading boost in `order=explore` (library & search) while keeping the recipe findable in library/search totals.
- **Property 3 — Wire-shape invariance:** Responses from `/api/schedule/fill-the-gap`, `/api/discovery`, `/api/recipes`, and `/api/recipes/search` with active agent suggestions validate identically against `specs/openapi.yaml` and contain zero extra properties.

## First Observable Slice

The tracer-bullet vertical slice establishes the universal `/api/suggestions` contract, PostgreSQL persistence, and one live boosted household surface end-to-end before fanning out to the remaining ranking surfaces and `/mcp` tools:

1. **Contract & Client:** Add `specs/openapi/paths/suggestions.yaml` and `specs/openapi/schemas/suggestions.yaml` (`GET /api/suggestions`, `PUT /api/suggestions`, `DELETE /api/suggestions`, `DELETE /api/suggestions/{recipeId}` with required `X-Agent-Id` header), register in `specs/openapi/manifest.yaml`, bundle `specs/openapi.yaml`, regenerate Kiota (`task gen:client`), and add stateful mock handlers in `pwa/e2e/mock-api/routes/suggestions.ts`.
2. **Persistence & Owner:** Add `api/database/schema.d/150-agent-suggestions.sql` (+ `compatibility.d/170-agent-suggestions.sql` and `task db:bundle`), map `AgentSuggestion` in `RecipeDbContext`, and implement `AgentSuggestionService` + `SuggestionsController`.
3. **First Boosted Surface:** Wire `AgentSuggestionService` into `ScheduleGapFillService.FillTheGapAsync` and verify via PostgreSQL-backed integration test that `PUT /api/suggestions` causes the suggested recipe to rank #1 in `GET /api/schedule/fill-the-gap`, disappears when scheduled or expired, and emits `suggestions_invalidated`.

Subsequent slices add (2) `DiscoveryService`, `RecipeQueryService`, `RecipeSearchBrowseService`, `HistoricalInterestService` generation fingerprint, and Demo reset clearing, and (3) `/mcp` Streamable HTTP transport and the MCP read/write ACL tools.

## State, Concurrency and Recovery

- **Idempotent Upserts:** `PUT /api/suggestions` accepts a batch of `{ recipeId, priority, ttlSeconds?, expiresAt? }` items (bounded to e.g. `1..50` items per call; empty array rejected with `400`, while `DELETE /api/suggestions` clears all for that agent). Upserting an existing `(agent_id, recipe_id)` updates `priority`, `updated_at`, and `expires_at` atomically inside a single database transaction; if any `recipeId` is missing, soft-deleted (`DeletedAt != null`), or unready (`!IsReady`), the entire transaction rolls back with `400`.
- **Snapshot Consistency & Pagination Guards:** Ranking reads (`FillTheGapAsync`, `GetRecipesForDiscoveryAsync`, `GetRecipesList(order: "explore")`, `RecipeSearchBrowseService`) execute inside `VotingBoundary.BeginAsync` (`IsolationLevel.RepeatableRead`). `HistoricalInterestService.CaptureAsync` (or a combined ordering fingerprint) folds both the active non-expired `agent_suggestions` state and the current calendar-blocked state for those suggested recipe IDs into `historyGeneration`. If suggestions are added, removed, expired, or scheduled mid-pagination, `GET /api/recipes?order=explore&page=2&historyGeneration=...` and `BrowseContinuation` return `409`, triggering the PWA's existing clean page-1 refresh.
- **TTL Expiration Without Background Dependency:** Active reads always filter `expires_at > clock.UtcNow` at query time so expiration is exact to the millisecond without depending on a background sweeper. `SetForAgentAsync` opportunistically prunes rows where `expires_at <= clock.UtcNow` to keep the table compact.

## Persistence and Side Effects

- **Schema (`agent_suggestions`):**
  - `agent_id VARCHAR(64) NOT NULL`
  - `recipe_id UUID NOT NULL REFERENCES recipes(id) ON DELETE CASCADE`
  - `priority INTEGER NOT NULL DEFAULT 0`
  - `created_at TIMESTAMPTZ NOT NULL`
  - `updated_at TIMESTAMPTZ NOT NULL`
  - `expires_at TIMESTAMPTZ NOT NULL`
  - `PRIMARY KEY (agent_id, recipe_id)`
  - `INDEX idx_agent_suggestions_active ON agent_suggestions (expires_at, priority, created_at, recipe_id)`
- **Commit-Then-Publish Boundary:** `AgentSuggestionService` commits the PostgreSQL transaction first, then invokes `IScheduleEventPublisher.PublishAllSuggestionsInvalidatedAsync()` in a logged `try/catch` block (matching `ScheduleAssignmentService`), ensuring a transient SSE subscriber failure never rolls back or masks a committed suggestion write.
- **Demo Mode Reset:** Add `db.AgentSuggestions.ExecuteDeleteAsync()` to the transient activity reset transaction in `ManagementProcessor` / `DemoManagementService` alongside votes, calendar events, and weekly household interest so demo resets remain deterministic.

## Compatibility, Rollout and Reversal

- **Additive Wire & Schema Changes:** `agent_suggestions` is a new table with no foreign keys pointing *into* it, `/api/suggestions` and `/mcp` are net-new paths, and existing PWA endpoints preserve their exact JSON schemas and semantics when `agent_suggestions` is empty.
- **Reversal:** Removing `/mcp` and `/api/suggestions` routes and dropping `agent_suggestions` restores prior behavior with zero data loss to recipes, meal plans, votes, or `weekly_household_interest`.

## Operational Diagnosis

- Emit structured Serilog events on suggestion mutations and MCP tool calls with `AgentId`, `ToolName`, `SuggestionCount`, and `ElapsedMs`.
- Never log `X-Hearth-Secret`, `Authorization` Bearer tokens, or raw cookie headers.
- Validation failures (`400` missing `X-Agent-Id`, invalid `recipeId`, out-of-range MCP week window `> 52`) return actionable error messages distinguishable from `401` credential rejection and `500` storage errors.

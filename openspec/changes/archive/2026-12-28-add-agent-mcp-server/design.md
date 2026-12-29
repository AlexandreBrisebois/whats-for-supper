# Design

## Context and Existing Ownership

Refer to `proposal.md` for motivation and scope, and `specs/` deltas for normative behavior.

### Observed Source Owners & Seams

- **Authentication & Request Identity:** `api/src/RecipeApi/Program.cs` enforces a global `RequireAuthenticatedUser()` `AuthorizeFilter` backed by `api/src/RecipeApi/Infrastructure/HearthAuthenticationHandler.cs` (`X-Hearth-Secret` or HMAC Bearer token). Member identity uses `FamilyMemberIdModelBinder` (`X-Family-Member-Id`); agent identity (`X-Agent-Id`) is net-new.
- **Database Schema & Persistence:** Desired schema fragments live in `api/database/schema.d/` and transition fragments in `api/database/compatibility.d/`, bundled via `task db:bundle` (`psqldef`), with EF Core mappings in `api/src/RecipeApi/Data/RecipeDbContext.cs` and physical deletion tracking in `RecipePhysicalDeletions`.
- **Canonical Schema.org v3 Recipe Projection:** `api/src/RecipeApi/Services/Recipes/SchemaOrgRecipeDocumentWriter.cs` already projects in-memory `StructuredRecipeContent` + `RawMetadata` (`SchemaOrgRecipe.cs`, including `recipeYield`, structured `HowToSupply` quantities/packages, `HowToStep` instructions, `suitableForDiet`, and `NutritionInformation`) without touching NAS disk files.
- **Rotation, Human-Off & Nightly Dreaming:** `api/src/RecipeApi/Services/Recipes/RecipeRotation.cs` (`Suitable(recipe)`), `api/src/RecipeApi/Services/Processors/ReconcileRecipeRotationProcessor.cs` (nightly `COOKED_COOLDOWN_WEEKS` reconciliation writing `CookedSuppressed` and `IsDiscoverable`), and `api/src/RecipeApi/Services/Recipes/RecipeMutationService.cs` (human `IsDiscoverable` toggle setting `RotationHumanOff = !value, RotationSource = "Human"`) own `recipes` rotation columns.
- **Meal Plans, Portions & Grocery Extras:** `api/src/RecipeApi/Services/Schedule/ScheduleReadService.cs`, `SupperServingsService`, `HostingOccasions`, `CalendarEvents` (`PreparedServings`, `NonCookingKind`, `NonCookingLabel`), `SupperDishes` (`Role`, `Position`), and `GroceryExtraOccurrences` own dated schedule and shopping-extra state under `DeploymentCalendar` and `IClock`.
- **Weekly Household Interest, Live Matches & Ordering Generation:** `api/src/RecipeApi/Services/Schedule/HistoricalInterestService.cs` captures `HistoricalInterestSnapshot(Generation, Weeks, Counts)` inside `VotingBoundary.BeginAsync`; `RecipeMatches` (`vw_recipe_matches`) + `FamilyMatchRule.RequiredLikes` identify member-anonymous consensus matches in the active voting round.
- **Four Household Ranking Seams:**
  1. **Discovery (`GET /api/discovery`):** `api/src/RecipeApi/Services/Family/DiscoveryService.cs` queries `vw_discovery_recipes` (unvoted by member, not planned in current or `VotingOpen` week) and orders by `VoteCount` desc, `LastCookedDate` asc, `history.OrderKey` desc, `Id` asc so household members converge quickly on liked dishes.
  2. **Suggestions (`GET /api/schedule/fill-the-gap`):** `api/src/RecipeApi/Services/Schedule/ScheduleGapFillService.cs` fills up to 5 `ScheduleRecipeDto` cards across `live-liked` (`RecipeMatches >= requiredLikes`), `HistoricalInterestService`, and `DiscoveryRecipes` fallback, excluding `assignedIds`, `!IsReady`, and `CookedSuppressed`.
  3. **Library Explore (`GET /api/recipes?order=explore`):** `api/src/RecipeApi/Services/Recipes/RecipeQueryService.cs` orders ready, undeleted recipes by `LastCookedDate == null ? 0 : 1`, `LastCookedDate` asc, `history.OrderKey` desc, `CreatedAt` desc, `Id` asc.
  4. **Search Browse / Smart Sort (`POST /api/recipes/search`):** `api/src/RecipeApi/Services/Search/RecipeSearchBrowseService.cs` (`RankedBrowseRows`) applies the server calendar guard (`SupperDishes` on `>= today` with `Planned | Locked | AwaitingConsensus`, or `Cooked` in the selected week) to suppress `IsPromotionEligible` on scheduled meals while keeping them in results.
- **Live Invalidation & Demo Reset:** `IScheduleEventPublisher.PublishAllSuggestionsInvalidatedAsync()` (`api/src/RecipeApi/Infrastructure/SseEventPublisher.cs`) broadcasts `suggestions_invalidated` across open PWA sessions; `ManagementProcessor` / `DemoManagementService` clear transient Demo Mode activity.

## Decisions and Tradeoffs

### 1. `/mcp` as Dedicated Agent BFF vs. REST Parity

- **Option A — Embedded `/mcp` Streamable HTTP as Dedicated Agent BFF (No REST `/api/suggestions` or `/api/recipes/updates`):** Host `/mcp` in-process inside `RecipeApi` (`ModelContextProtocol.AspNetCore`) sharing `HearthAuthenticationHandler`, `RecipeDbContext`, `DeploymentCalendar`, `IClock`, and `IScheduleEventPublisher`. Keep agent-tailored sync, history, and `boost`/`show`/`hide` write tools exclusively on `/mcp` so `specs/openapi.yaml`, Kiota TypeScript generation, and `pwa/e2e/mock-api` remain completely untouched. (Deterministic Python code in `agents/dietitian` or future `agents/grocery-specials` invokes `/mcp` tools directly over JSON-RPC for DuckDB ETL without passing catalog payloads through an LLM prompt.)
- **Option B — Full REST/OpenAPI Parity for Agent Reads & Writes:** Mirror every `/mcp` capability (`GET /api/recipes/updates`, `/api/suggestions`, multi-week schedule reads) in `specs/openapi/`, forcing Kiota TS client codegen and stateful `pwa/e2e/mock-api` maintenance for routes the browser never calls.
- **Strong Recommendation: Option A.** Validated against `contract-testing.md` and the North Star: zero PWA contract bloat, single C# runtime owner, and clean multi-agent BFF ergonomics.

### 2. Read-Time TTL Overlay (`boost` | `show` | `hide`) vs. Mutating `recipes.is_discoverable` (`Design-It-Twice`)

- **Shape A — Agents toggle `recipes.is_discoverable` / `cooked_suppressed` directly:** Fails in two directions: (1) nightly Dreaming (`ReconcileRecipeRotationProcessor`) immediately overwrites agent cooldown-lifts or hides back to `Suitable && !RotationHumanOff && !suppressed` overnight before the family votes; (2) setting `RotationHumanOff = true` permanently bricks recipes as if a human excluded them, violating `recipe-rotation` provenance invariants.
- **Shape B — Cohesive `AgentSuggestionService` + immutable read-time `AgentSuggestionSnapshot` (`Design-It-Twice` winner):**
  ```csharp
  public enum AgentSuggestionIntent : short { Boost = 0, Show = 1, Hide = 2 }

  public sealed record RankedAgentBoost(
      Guid RecipeId,
      int BestPriority,
      int BoostingAgentCount,
      DateTimeOffset EarliestCreatedAt);

  public sealed record AgentSuggestionSnapshot(
      string Fingerprint,
      IReadOnlyList<RankedAgentBoost> OrderedBoosts,
      IReadOnlyDictionary<Guid, int> BoostRankIndex,
      IReadOnlySet<Guid> CooldownLiftedIds, // active Boost or Show
      IReadOnlySet<Guid> HiddenFromDiscoveryIds) // active Hide without overriding Boost or Show
  {
      public Expression<Func<T, int>> BoostOrderKey<T>(IReadOnlySet<Guid>? excludedIds = null);
  }
  ```
  - `recipes` rotation columns remain untouched by agents.
  - While `expires_at > clock.UtcNow`, `CooldownLiftedIds` (`Boost` or `Show`) temporarily lift `cooked_suppressed` into Discovery and Suggestions **only** when `!recipe.RotationHumanOff && RecipeRotation.Suitable(recipe)` (validated on write and re-checked on read in case a human subsequently turns a recipe off or edits meal types).
  - `HiddenFromDiscoveryIds` (`Hide` where no peer agent holds an active `Boost` or `Show`) snoozes overrepresented dishes out of Discovery and Suggestions non-match pools until `expires_at`, while leaving Library and explicit Search 100% intact.
  - In `RecipeMutationService`, whenever a human explicitly sets `dto.IsDiscoverable == true`, `AgentSuggestionService.ClearActiveHidesForRecipeAsync(recipe.Id)` deletes active `Hide` rows for that recipe inside the mutation flow so human intent wins immediately.
- **Strong Recommendation: Shape B.** Zero Dreaming races, automatic recovery when TTLs expire or an agent container stops, sacred `RotationHumanOff` protection, and clean multi-agent composition (`Boost` > `Show` > `Hide`, with `BoostingAgentCount DESC` rewarding multi-agent agreement between e.g. `dietitian` and `grocery-specials`).

### 3. Preserving Human Voting Convergence in Discovery & Suggestions

- **Option A — Agent `boost` overrides live `VoteCount` in Discovery and crowds out `live-liked` in Suggestions:** A buffer of 5–15 agent boosts buries dishes Member 1 already liked in Discovery (breaking quick convergence for Member 2) and consumes all 5 cards in Suggestions ahead of the family's own matched dishes.
- **Option B — Human Votes Lead, Agent Boosts Lead Unvoted & Break Ties (`Strong Recommendation`):**
  - **Discovery (`DiscoveryService`):** Query `Recipes` directly (or union `vw_discovery_recipes` with cooldown-lifted `CooldownLiftedIds` minus `HiddenFromDiscoveryIds`) and order by `VoteCount DESC` → `snapshot.BoostOrderKey` (`BestPriority ASC`, `BoostingAgentCount DESC`, `EarliestCreatedAt ASC`) → `LastCookedDate ASC` → `history.OrderKey DESC` → `Id ASC`. At round start (`VoteCount == 0`), balanced agent boosts sit at `#1..#K` so Member 1 votes on them first; once liked (`VoteCount >= 1`), they stay on top by `VoteCount` so Member 2 converges immediately.
  - **Suggestions (`ScheduleGapFillService`):** Pool 1 = `live-liked` matches (`LikeCount >= requiredLikes`, allowing `!CookedSuppressed || CooldownLiftedIds` and using `BoostOrderKey` to break ties); Pool 2 = unmatched eligible `OrderedBoosts`; Pool 3 = `HistoricalInterest` (`!CookedSuppressed && !HiddenFromDiscoveryIds`); Pool 4 = Discovery fallback (`((IsDiscoverable && !CookedSuppressed) || CooldownLiftedIds) && !HiddenFromDiscoveryIds`).

### 4. Cookbook Sync & Canonical Schema.org v3 `recipe.json` over `/mcp`

- **Option A — Single-ID `get_recipe` with bespoke MCP ingredient DTO and `2/4/6` scaling:** Requires `O(N)` sequential calls to mirror a cookbook into DuckDB and drops package capacities, cooking methods, and scraped `NutritionInformation`.
- **Option B — 2-Step `list_recipe_manifest(updatedSince?)` + Batch `get_recipes(recipeIds)` with Canonical Schema.org v3 `recipe.json` (`Strong Recommendation`):**
  1. `list_recipe_manifest(updatedSince?)`: Single indexed query returning `{ id, updatedAt, isDiscoverable, cookedSuppressed, rotationHumanOff, supperSuitable, rating, lastCookedDate, deletedAt }` plus `RecipePhysicalDeletions` IDs since `updatedSince` so local agent stores (e.g., DuckDB) update rotation flags in one call and detect new, edited, or deleted recipes.
  2. `get_recipes(recipeIds)` (`1..50` IDs): Projects each ready, undeleted recipe's canonical Schema.org v3 `recipe.json` in-memory from PostgreSQL via `SchemaOrgRecipeDocumentWriter` (zero NAS disk I/O, preserving native `recipeYield`, `HowToSupply` quantities/units/packages, `HowToStep` instructions, `suitableForDiet`, and `NutritionInformation`) wrapped with household metadata `{ id, updatedAt, focuses, mealTypes, rating, notes, lastCookedDate, isDiscoverable, cookedSuppressed, rotationHumanOff, supperSuitable }`.

### 5. Testable Correctness Properties

- **Property 1 — Cross-agent isolation & deterministic composition:** Interleaved `set_suggestions` and `remove_suggestions` calls by distinct `X-Agent-Id` identities `A != B` never mutate `list_my_suggestions(B)`. Across agents, active `Boost` overrides `Show` and `Hide`, and a recipe boosted at priority `p` by both `A` and `B` ranks ahead of a recipe boosted at priority `p` by `A` alone.
- **Property 2 — Sacred human precedence & Dreaming non-interference:** Setting `Boost`, `Show`, or `Hide` never mutates `recipes.is_discoverable`, `recipes.rotation_human_off`, or `recipes.cooked_suppressed`. `set_suggestions` rejects `Boost`/`Show` on `RotationHumanOff` or non-supper-suitable recipes; if a human later turns Discovery OFF (`RotationHumanOff = true`), read-time filtering drops any prior `Boost`/`Show` immediately; if a human turns Discovery ON (`IsDiscoverable = true`), active `Hide` rows for that recipe are deleted.
- **Property 3 — TTL & planned-cooldown monotonicity:** Advancing `FakeClock` to `>= expiresAt` or scheduling a boosted recipe on `>= today` (`CalendarPromotionGuard`) removes it from Discovery and Suggestions and cools down its leading boost in Library Explore and Search Browse while keeping it in Library/Search totals (and `Hide` never removes a recipe from Library or Search).
- **Property 4 — Wire-shape invariance:** Responses from `/api/schedule/fill-the-gap`, `/api/discovery`, `/api/recipes`, and `/api/recipes/search` with active `Boost`/`Show`/`Hide` rows validate identically against `specs/openapi.yaml` with zero extra fields.

## First Observable Slice

1. **Persistence, Snapshot Owner & `/mcp` Host Foundation:** Add `ModelContextProtocol.AspNetCore`, `api/database/schema.d/150-agent-suggestions.sql` (+ `compatibility.d/170-agent-suggestions.sql` and `task db:bundle`), `AgentSuggestion` EF mapping, `AgentIdResolver` (`X-Agent-Id`), `AgentSuggestionService`, and `/mcp` Streamable HTTP endpoint exposing `set_suggestions`, `list_my_suggestions`, and `remove_suggestions`.
2. **First Boosted/Shaped Household Surfaces (Discovery & Suggestions + Human Precedence):** Wire `AgentSuggestionService` into `DiscoveryService`, `ScheduleGapFillService`, and `RecipeMutationService` (human-ON `Hide` clearing), proving end-to-end over HTTP `/mcp` → PostgreSQL → `/api/discovery` & `/api/schedule/fill-the-gap` that `Boost`, `Show`, and `Hide` shape Discovery proportions, lift cooked cooldown safely, preserve `VoteCount DESC` convergence and `live-liked` Pool 1 priority, honor `RotationHumanOff`, and emit `suggestions_invalidated`.
3. **Subsequent Slices:** (2) `CalendarPromotionGuard`, Library Explore, Search Browse cooldown, `HistoricalInterestService` `historyGeneration` coherence, and Demo reset cleanup; (3) `/mcp` read BFF tools (`list_recipe_manifest`, batch Schema.org v3 `get_recipes`, `search_recipes`, enriched `get_meal_plans`, and `get_historical_interest` with anonymous current-round matches).

## State, Concurrency and Recovery

- **Atomic Batch Upserts:** `set_suggestions` accepts `1..100` items `{ recipeId, intent: "boost" | "show" | "hide", priority?, ttlSeconds? }` (default 7 days from `clock.UtcNow`). `priority` is required when `intent == "boost"` and rejected/ignored otherwise. All items validate and upsert atomically inside one database transaction; unknown, soft-deleted, `!IsReady`, or (`intent in {boost, show}` and (`RotationHumanOff` or `!RecipeRotation.Suitable`)) items reject the batch with a structured error and zero partial writes.
- **Repeatable-Read Ranking & Pagination Coherence:** Ranking reads execute inside `VotingBoundary.BeginAsync` (`IsolationLevel.RepeatableRead`). `HistoricalInterestService.CaptureAsync` (or combined ordering generation) hashes active non-expired `agent_suggestions` state and calendar-blocked boost state into `historyGeneration` so mid-pagination changes return `409` cleanly.
- **Exact Query-Time TTL:** Active reads filter `expires_at > clock.UtcNow` at query time; `SetForAgentAsync` opportunistically prunes expired rows (`expires_at <= clock.UtcNow`).

## Persistence and Side Effects

- **Schema (`agent_suggestions`):**
  - `agent_id VARCHAR(64) NOT NULL`
  - `recipe_id UUID NOT NULL REFERENCES recipes(id) ON DELETE CASCADE`
  - `intent SMALLINT NOT NULL` (`0 = Boost, 1 = Show, 2 = Hide`)
  - `priority INTEGER NULL` (non-null iff `intent = 0`)
  - `created_at TIMESTAMPTZ NOT NULL`
  - `updated_at TIMESTAMPTZ NOT NULL`
  - `expires_at TIMESTAMPTZ NOT NULL`
  - `PRIMARY KEY (agent_id, recipe_id)`
  - `CHECK ((intent = 0 AND priority IS NOT NULL) OR (intent IN (1, 2) AND priority IS NULL))`
  - `INDEX idx_agent_suggestions_active ON agent_suggestions (expires_at, intent, priority, created_at, recipe_id)`
- **Commit-Then-Publish SSE:** Commit the PostgreSQL transaction first, then invoke `IScheduleEventPublisher.PublishAllSuggestionsInvalidatedAsync()` inside a logged `try/catch`.
- **Demo Mode Reset:** Add `db.AgentSuggestions.ExecuteDeleteAsync()` to transient activity clearing in `ManagementProcessor` / `DemoManagementService`.

## Compatibility, Rollout and Reversal

- **Zero PWA / OpenAPI Drift:** `/mcp` and `agent_suggestions` are purely additive; `specs/openapi.yaml`, `pwa/`, and `recipes` rotation columns remain untouched.
- **Reversal:** Unmapping `/mcp` and dropping `agent_suggestions` restores prior behavior with zero data loss or dirty flags on `recipes`.

## Operational Diagnosis

- Emit structured Serilog events on `/mcp` tool calls and suggestion mutations with `AgentId`, `ToolName`, `BoostCount`, `ShowCount`, `HideCount`, and `ElapsedMs`.
- Never log `X-Hearth-Secret`, `Authorization` Bearer tokens, or raw cookie headers.

# Proposal

## Why

**Priority tier:** `P1 Should-Have`

Households want autonomous background agents—starting with a Dietitian Agent and expanding to peer agents such as a local grocery-specials scout—to study their real supper history, portions, recipe ingredients, and collective tastes, and gently steer weekly meal rotation without forcing the family to supervise an AI inbox or altering the warm, familiar PWA surfaces they trust. Grounded in `docs/design/creative-direction-north-star.md` (*Carry the work, preserve choice* and *Make it feel like their home*), an embedded Model Context Protocol (MCP) Agent Backend-for-Frontend (BFF) lets multiple specialized agents shoulder rotation and curation homework while the household keeps every meaningful supper choice in Planner, Suggestions, Discovery, and Recipes.

Today, `api/src/RecipeApi` exposes single-week PWA schedule endpoints (`GET /api/schedule`), library/search endpoints (`GET /api/recipes`, `POST /api/recipes/search`), and internal `HistoricalInterestService` boosting, but provides neither an `/mcp` Agent BFF (with incremental cookbook manifest sync, Schema.org v3 `recipe.json` batch reads, dated portion/non-cooking/grocery-extra meal history, and open-round match visibility) nor a TTL-bounded, multi-agent `boost` / `show` / `hide` curation overlay across Discovery, Suggestions (`GET /api/schedule/fill-the-gap`), and Explore/Search (`order=explore`).

## Outcome and Scope

Success is established when one or more authenticated external agents (`X-Hearth-Secret` or HMAC Bearer token plus `X-Agent-Id`, e.g. `dietitian` and `grocery-specials`) can:

1. Connect to `RecipeApi` over Streamable HTTP at `/mcp` (acting as the dedicated Agent BFF with **zero** public OpenAPI, Kiota client, or PWA mock churn) to:
   - Sync a local cookbook mirror efficiently in two calls via `list_recipe_manifest(updatedSince?)` (returning rotation/eligibility flags, `rating`, `lastCookedDate`, `updatedAt`, and deletions) and batch `get_recipes(recipeIds)` (returning canonical Schema.org v3 `recipe.json` projected in-memory from PostgreSQL—including native `recipeYield`, structured `HowToSupply` quantities/packages, `HowToStep` instructions, `suitableForDiet`, and scraped `NutritionInformation`—wrapped with household `focuses`, `mealTypes`, `rating`, and `notes`).
   - Read multi-week meal plans via `get_meal_plans(fromWeekOffset, toWeekOffset)` including `DeploymentCalendar` `today`, household `usualServings`, dated `effectiveServings`, `isHosting`, exact `nonCookingKind` / `nonCookingLabel` (leftovers vs. takeout), all `main`/`side` `SupperDishes`, and weekly `groceryExtras`.
   - Read `WeeklyHouseholdInterest` counts (`H`) alongside member-anonymous `currentRoundMatchedRecipeIds` via `get_historical_interest`, plus run ad-hoc text/filter queries via `search_recipes`.
2. Propose, list, and remove their own TTL-bounded curation directives (`intent: "boost" | "show" | "hide"`, isolated by `X-Agent-Id`) via `/mcp` tools (`set_suggestions`, `list_my_suggestions`, `remove_suggestions`) as a **read-time overlay** that never mutates `recipes.is_discoverable` or `recipes.rotation_human_off`:
   - `boost` (with `priority`): bubbles eligible supper recipes up in unvoted Discovery, Suggestions, Library Explore, and Search Browse, and temporarily lifts `cooked_suppressed` (`COOKED_COOLDOWN_WEEKS`) while active.
   - `show`: temporarily lifts `cooked_suppressed` into normal Discovery rotation without jumping ahead of the queue.
   - `hide`: gently snoozes overrepresented dishes (e.g., excess pasta) out of Discovery and Suggestions non-match pools until `expiresAt` while keeping them 100% visible in Library and Search—automatically returning when the TTL expires, and clearing immediately if a human toggles `"In Discovery"` (`isDiscoverable: true`) in the PWA.
3. Preserve quick human voting convergence and untouched PWA response contracts across all four surfaces:
   - In **Discovery** (`GET /api/discovery`), `VoteCount DESC` remains the primary sort key followed by active `boost` priority, so unvoted agent boosts sit at the top of Discovery to be voted on first and then remain on top via live `VoteCount` for fast family convergence.
   - In **Suggestions** (`GET /api/schedule/fill-the-gap`), `live-liked` consensus matches remain Pool 1 (with `boost` breaking ties) and unmatched active `boost`s form Pool 2 ahead of historical interest and fallback.
   - Multi-agent directives compose deterministically (`boost` > `show` > `hide`, ranking `boost`s by best `priority` ascending, distinct boosting-agent count descending so multi-agent agreement wins ties, earliest `createdAt` ascending, and recipe ID), with live `suggestions_invalidated` SSE updates, `historyGeneration` rotation, and planned-meal cooldown.

### Resolved Decisions

- **Pure `/mcp` Agent BFF (Philosophy A, no REST `/api/suggestions`):** Host `/mcp` in-process inside `RecipeApi` over Streamable HTTP and expose all agent reads and `boost`/`show`/`hide` writes strictly as `/mcp` tools. Omit REST `/api/suggestions` and `/api/recipes/updates` so `specs/openapi/`, Kiota TypeScript codegen, and `pwa/e2e/mock-api` remain untouched.
- **Read-time TTL overlay vs. mutating `recipes.is_discoverable`:** Store `boost`, `show`, and `hide` directives in `agent_suggestions` with `expires_at` (default 7 days) instead of writing `recipes.is_discoverable`, preventing overnight races with nightly Dreaming (`ReconcileRecipeRotationProcessor`) and guaranteeing `rotation_human_off` remains strictly human-owned.
- **Human precedence & convergence:** `boost` and `show` cannot override `rotation_human_off` or non-supper suitability (`!RecipeRotation.Suitable(recipe)`). Manual human `"In Discovery"` ON (`PATCH /api/recipes/{id}`) immediately deletes active `hide` rows for that recipe. Discovery keeps `VoteCount DESC` ahead of `boost` priority, and Suggestions keeps `live-liked` matches in Pool 1 ahead of unmatched `boost`s in Pool 2.
- **2-step cookbook sync with canonical Schema.org v3 `recipe.json`:** Expose `list_recipe_manifest(updatedSince?)` + batch `get_recipes(recipeIds)` projecting canonical Schema.org v3 `recipe.json` from PostgreSQL (`SchemaOrgRecipeDocumentWriter`, zero NAS disk I/O) wrapped with lightweight household tags/notes.
- **Multi-agent composition:** Isolate mutations by `X-Agent-Id`, resolve cross-agent intents as `boost` > `show` > `hide`, and break equal-`priority` boost ties by `boostingAgentCount DESC` so recipes endorsed by multiple peer agents (e.g., `dietitian` + `grocery-specials`) rise naturally.

### Explicit Deferrals

- **Per-agent cryptographic API tokens & RBAC scopes:** Deferred while agents run inside the trusted `wfs-internal` Hearth boundary (`X-Hearth-Secret` + `X-Agent-Id`).
- **User-facing agent attribution, rationale badges, or dietary rules inside WFS:** Intentionally excluded; PWA wire DTOs remain unchanged and each agent (such as `agents/dietitian`) owns its own food guide, backoff memory, and CLI/log diagnostics privately.
- **Direct agent mutation of scheduled suppers, grocery lists, or recipes:** Out of scope; agents shape Discovery and Suggestions overlays only, preserving household choice.
- **Internal codebase rename of legacy `QuickFind` symbols:** User-visible EN/FR UI copy in `pwa/src/locales/` already says `"Suggestions"`; internal symbol/baseline-spec identifier cleanup (`QuickFindModal.tsx`, legacy requirement keys) is deferred to a separate chore change.

## What Changes

- Add an embedded Streamable HTTP MCP server at `/mcp` in `api/src/RecipeApi` protected by `HearthAuthenticationHandler` and `X-Agent-Id` validation (`1..64` ASCII identifier characters), exposing read tools (`list_recipe_manifest`, `get_recipes`, `search_recipes`, `get_meal_plans`, `get_historical_interest`, `list_my_suggestions`) and write tools (`set_suggestions`, `remove_suggestions`).
- Add a PostgreSQL `agent_suggestions` table (`agent_id`, `recipe_id`, `intent`, nullable `priority`, `created_at`, `updated_at`, `expires_at` with `ON DELETE CASCADE` to `recipes`) and `AgentSuggestionService` managing TTL expiration, `boost`/`show`/`hide` eligibility guards (`!RotationHumanOff && RecipeRotation.Suitable`), multi-agent snapshot aggregation, human-ON `hide` clearing in `RecipeMutationService`, `historyGeneration` fingerprinting, `PublishAllSuggestionsInvalidatedAsync()` SSE events, and Demo Mode transient clearing.
- Update ranking and eligibility in `DiscoveryService`, `ScheduleGapFillService`, `RecipeQueryService` (`order=explore`), and `RecipeSearchBrowseService` (`order=explore` / browse promotion) to consume `AgentSuggestionSnapshot` and shared `CalendarPromotionGuard` planned-meal cooldown without altering any OpenAPI schema or PWA DTO.

## Capabilities

### New Capabilities

- `agent-mcp-server`: Embedded `/mcp` Streamable HTTP Agent BFF, `Hearth` + `X-Agent-Id` authentication and per-agent isolation, incremental `list_recipe_manifest` + batch Schema.org v3 `get_recipes` sync, enriched `get_meal_plans` (portions, hosting, non-cooking kinds, weekly grocery extras) and `get_historical_interest` (including anonymous current-round matches), and TTL-bounded multi-agent `boost` / `show` / `hide` persistence, human-precedence guards, and live invalidation.

### Modified Capabilities

- `recipe-discovery`: Apply TTL-bounded `boost`/`show` (lifting `cooked_suppressed` without overriding `RotationHumanOff` or non-supper suitability) and `hide` overlays to Discovery eligibility, exclude upcoming planned agent boosts, and order eligible Discovery candidates by `VoteCount` descending first, then active `boost` priority ascending (with multi-agent consensus tie-break), cooking recency, and historical interest `H`.
- `meal-assignment`: Keep `live-liked` consensus matches as Pool 1 in Suggestions (`GET /api/schedule/fill-the-gap`, permitting `boost`/`show` cooldown lift and breaking equal-recency/like ties via active `boost`), place unmatched eligible active `boost` recipes in Pool 2 ahead of historical interest (Pool 3) and Discovery fallback (Pool 4, respecting `show`/`hide`), and preserve the 5-item cap and `ScheduleRecipeDto` shape.
- `recipe-library`: Boost active, non-expired, non-calendar-blocked `boost` suggestions to the front of `GET /api/recipes?order=explore` (while never hiding `hide`-snoozed recipes from the library), cool down planned boosts, and fold active suggestion state into `historyGeneration`.
- `recipe-search`: Boost active, non-expired, non-calendar-blocked `boost` suggestions ahead of browse-promotion and ordinary rediscovery candidates in `POST /api/recipes/search` smart/browse ordering (without hiding `hide`-snoozed recipes), cool down planned boosts, and keep continuation generations coherent.

## Impact

- **Contracts & PWA (`specs/openapi/`, `pwa/`):** **Zero** OpenAPI, Kiota client, `pwa/e2e/mock-api`, UI, or store changes. Existing `suggestions_invalidated` SSE listeners and `409` generation/continuation refresh flows reconcile updated decks automatically.
- **Backend (`api/`):** NuGet dependency on `ModelContextProtocol.AspNetCore`, `psqldef` schema fragment under `api/database/schema.d/` (+ `compatibility.d/` and `task db:bundle`), EF mapping in `api/src/RecipeApi/Data/RecipeDbContext.cs`, `AgentIdResolver`, `AgentSuggestionService`, `CalendarPromotionGuard`, MCP tool/ACL projection classes under `api/src/RecipeApi/Mcp/` (reusing `SchemaOrgRecipeDocumentWriter`), human-ON `hide` clearing in `RecipeMutationService`, Demo reset clearing in `ManagementProcessor` / `DemoManagementService`, and ranking integration in `DiscoveryService`, `ScheduleGapFillService`, `RecipeQueryService`, `RecipeSearchBrowseService`, and `HistoricalInterestService`.

# Proposal

## Why

**Priority tier:** `P1 Should-Have`

Households want external AI assistants and home automations to study their real supper history, recipe ingredients, and collective tastes—and quietly float timely meal ideas—without forcing the family to supervise an AI inbox or changing the warm, familiar PWA surfaces they already trust. Grounded in `docs/design/creative-direction-north-star.md` (*Carry the work, preserve choice* and *Make it feel like their home*), an embedded Model Context Protocol (MCP) server and universal suggestions API let an agent shoulder the background rotation homework while the household keeps every meaningful supper choice in Planner, Discovery, and Recipes.

Today, `api/src/RecipeApi` exposes week-at-a-time PWA endpoints (`GET /api/schedule`), library/search endpoints (`GET /api/recipes`, `POST /api/recipes/search`), and internal `HistoricalInterestService` boosting, but provides neither an MCP endpoint nor a persisted, agent-owned suggestion seam that feeds Quick Find (`GET /api/schedule/fill-the-gap`), Discovery (`GET /api/discovery`), and Recipes/Search smart exploration (`order=explore`).

## Outcome and Scope

Success is established when an authenticated external agent (`X-Hearth-Secret` or HMAC Bearer token plus `X-Agent-Id`) can:

1. Connect to `RecipeApi` over Streamable HTTP at `/mcp` and read materialized historical/upcoming weekly meal plans, `WeeklyHouseholdInterest` signals, recipe search results, structured recipe ingredients, and its own active suggestions through an Anti-Corruption Layer (ACL) mapped from internal services without altering existing PWA OpenAPI schemas or DTO shapes.
2. Propose, list, and remove its own TTL-bounded recipe suggestions via both `/mcp` write tools and a minimal universal OpenAPI REST endpoint at `/api/suggestions` (added to `specs/openapi/`), isolated by `X-Agent-Id`.
3. Have active, non-expired suggestions transparently prioritized ahead of the existing boosting strategy across all three suggestion/exploration surfaces—Quick Find (`GET /api/schedule/fill-the-gap`), Discovery (`GET /api/discovery`), and Explore/Smart Search (`GET /api/recipes?order=explore` and `POST /api/recipes/search` browse/smart ordering)—with zero PWA response shape changes, zero visible "agent" badges, automatic live invalidation (`suggestions_invalidated` SSE + `historyGeneration` rotation), and automatic planned-meal exclusion/cooldown when a suggested recipe is scheduled.

### Resolved Decisions

- **Embedded hosting & transport:** Host `/mcp` directly inside `RecipeApi` using Streamable HTTP so tools invoke C# services in-process under `DeploymentCalendar` and `IClock` with no extra container.
- **Auth & multi-agent ownership:** Reuse `HearthAuthenticationHandler` (`X-Hearth-Secret` or Bearer token) paired with `X-Agent-Id` so each agent manages only its own suggestion rows while supporting multiple agents in the future.
- **Universal OpenAPI addition, untouched existing contracts:** Add `/api/suggestions` to `specs/openapi/` (alongside generated client and stateful mock parity), while leaving all existing `/api/schedule`, `/api/recipes`, and `/api/discovery` request/response contracts unchanged.
- **Anti-Corruption Layer on `/mcp`:** Map MCP tool responses from service DTOs into dedicated MCP payload records so agent payloads can be pruned and reshaped over time without coupling to PWA contracts.
- **TTL & planned-meal cooldown:** Every suggestion carries an `expiresAt` timestamp (defaulting to 7 days when omitted). Scheduling a suggested recipe excludes it from Quick Find and Discovery and cools down its ranking boost in Explore and Smart Search (reusing the server calendar guard) without hiding the recipe from library or search results.

### Explicit Deferrals

- **Per-agent cryptographic API tokens & RBAC scopes:** Deferred because the deployment currently operates a single trusted household agent inside the Hearth boundary; if untrusted or third-party agents are introduced later, file a GitHub issue for revocable per-agent tokens.
- **User-facing agent attribution, rationale badges, or approval inbox UI:** Intentionally excluded; agent suggestions must remain indistinguishable from native household suggestions in the PWA.
- **Direct agent mutation of scheduled suppers or grocery lists:** Out of scope; agents propose suggestions only, preserving household choice.

## What Changes

- Add an embedded Streamable HTTP MCP server endpoint at `/mcp` in `api/src/RecipeApi` protected by household authentication and `X-Agent-Id` identification, exposing read tools (`get_meal_plans`, `get_historical_interest`, `search_recipes`, `get_recipe`, `list_my_suggestions`) and write tools (`set_suggestions`, `remove_suggestions`).
- Add a PostgreSQL `agent_suggestions` table (`agent_id`, `recipe_id`, `priority`, `created_at`, `updated_at`, `expires_at` with `ON DELETE CASCADE` to `recipes`) and `AgentSuggestionService` managing TTL expiration, per-agent ownership, `historyGeneration` fingerprinting, and `PublishAllSuggestionsInvalidatedAsync()` SSE notifications (plus clearing transient rows during Demo Mode resets).
- Add a minimal REST API at `/api/suggestions` (`GET`, `PUT`, `DELETE`, `DELETE /api/suggestions/{recipeId}`) to `specs/openapi/`, regenerated Kiota client output, and `pwa/e2e/mock-api` stateful handlers.
- Update server ranking in `ScheduleGapFillService`, `DiscoveryService`, `RecipeQueryService` (`order=explore`), and `RecipeSearchBrowseService` (`order=explore` / browse promotion) so active, non-expired agent suggestions bubble to the top when eligible and cool down/exclude cleanly when scheduled, without changing any existing response DTO.

## Capabilities

### New Capabilities

- `agent-mcp-server`: Embedded `/mcp` Streamable HTTP transport, `Hearth` + `X-Agent-Id` authentication and per-agent ownership, Anti-Corruption Layer read/write MCP tools (meal plan history, weekly household interest, recipe search, recipe ingredients, and suggestions), universal `/api/suggestions` REST API, and TTL-bounded `agent_suggestions` persistence and invalidation.

### Modified Capabilities

- `meal-assignment`: Prepend active, non-expired, unassigned, non-suppressed agent suggestions ahead of live-liked, historical-interest, and fallback pools in Quick Find (`GET /api/schedule/fill-the-gap`) while preserving the 5-item cap and `ScheduleRecipeDto` contract.
- `recipe-discovery`: Order active, non-expired agent suggestions ahead of non-suggested Discovery queue candidates while preserving member-unvoted and current/voting-open week planned exclusions and the `RecipeDto` contract.
- `recipe-library`: Boost active, non-expired agent suggestions that are not calendar-blocked to the front of `GET /api/recipes?order=explore`, cool down the boost when planned/cooked in the active guard window, and include active suggestion state in `historyGeneration`.
- `recipe-search`: Boost active, non-expired, non-calendar-blocked agent suggestions ahead of browse-promotion and ordinary rediscovery candidates in `POST /api/recipes/search` smart/browse ordering, cool down planned suggestions into ordinary ordering, and keep continuation generations coherent when suggestions change.

## Impact

- **Contracts & clients:** Additive domain partial under `specs/openapi/paths/` and `specs/openapi/schemas/` for `/api/suggestions`, bundled into `specs/openapi.yaml`, regenerated `pwa/src/lib/api/generated/`, and stateful mock parity in `pwa/e2e/mock-api`. No breaking changes to existing endpoints.
- **Backend (`api/`):** NuGet dependency on official C# MCP ASP.NET Core SDK (`ModelContextProtocol.AspNetCore`), `psqldef` schema fragment under `api/database/schema.d/` bundled via `task db:bundle` and EF mapping in `api/src/RecipeApi/Data/RecipeDbContext.cs`, new `AgentSuggestionService`, `SuggestionsController`, MCP tool definitions/ACL mappers, and ranking updates in `ScheduleGapFillService`, `DiscoveryService`, `RecipeQueryService`, `RecipeSearchBrowseService`, and `HistoricalInterestService` (+ Demo reset cleanup in `ManagementProcessor` / `DemoManagementService`).
- **PWA (`pwa/`):** Zero UI or store changes; existing `suggestions_invalidated` SSE handling and `409` continuation/generation refresh flows reconcile boosted results automatically.

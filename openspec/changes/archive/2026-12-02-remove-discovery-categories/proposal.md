# Proposal

## Why

Discovery intentionally pins its queue to `'Supper'` (`PINNED_DISCOVERY_CATEGORY = 'Supper'` in `pwa/src/app/(app)/discovery/page.tsx`) so households swipe one mixed pool that preserves weekly meal-plan variety and 3-of-4 consensus convergence, rather than grouping similar cuisines together. Yet `/discovery` still calls `GET /api/discovery/categories` on every mount, member switch, Pass-the-Phone handoff, and refresh and discards the result, while dead multi-category cycling state (`activeCategory`, `categoriesRef`, `categoryIndexRef`, `loadNextCategory`) and `VotingSession.ReadPendingDiscoveryMemberIdsAsync` counting non-`Supper` categories (`r.Category != "Supper"`) add latency, complexity, and a mismatch between `pendingDiscoveryMemberIds` and what Discovery displays.

## Outcome and Scope

Household Discovery requests `GET /api/discovery?category=Supper` directly without requesting `/api/discovery/categories`, and `VotingSession` derives `pendingDiscoveryMemberIds` solely from eligible unvoted `Supper`-suitable recipes.

### Exclusions

- Retains the optional `category` and `cuisine` query parameters on `GET /api/discovery` in `specs/openapi/paths/discovery.yaml` and `DiscoveryService.GetRecipesForDiscoveryAsync` so existing API contract tests and non-PWA callers remain unbroken.
- Does not change Discovery card ordering (`vote_count DESC`, `last_cooked_date ASC NULLS FIRST`, historical interest), consensus rules, or Quick Votes / Pass-the-Phone behavior.
- Does not touch recipe categorization persistence or backfill (handled separately in `fix-import-categorization-persistence`).

## What Changes

- **BREAKING (internal endpoint removal)**: Remove `GET /api/discovery/categories` from `specs/openapi/paths/discovery.yaml`, rebundle `specs/openapi.yaml`, regenerate the Kiota client (`pwa/src/lib/api/generated/`), and remove `DiscoveryController.GetCategories` and `DiscoveryService.GetAvailableCategoriesAsync`.
- Scope `VotingSession.ReadPendingDiscoveryMemberIdsAsync` (`api/src/RecipeApi/Services/VotingSession.cs`) to count only eligible unvoted `Supper`-suitable recipes rather than non-`Supper` categories.
- Remove `getCategories()` from `pwa/src/lib/api/discovery.ts`, remove `activeCategory` / `setActiveCategory` from `pwa/src/store/discoveryStore.ts`, and simplify `pwa/src/app/(app)/discovery/page.tsx` to load `getDiscoveryStack('Supper')` directly without category refs, wrap-around loops, or `loadNextCategory`.
- Remove `/api/discovery/categories` expectations and handlers from API unit tests (`api/src/RecipeApi.Tests/Services/DiscoveryServiceTests.cs`), `api/src/RestClient/05-discovery.rest`, PWA unit tests (`pwa/src/app/(app)/discovery/page.test.tsx`, `pwa/src/store/discoveryStore.test.ts`, `pwa/src/components/common/Navigation.test.tsx`, `pwa/src/hooks/useScheduleStream.test.ts`), `pwa/e2e/mock-api.ts`, and Playwright specs (`pwa/e2e/discovery.spec.ts`, `pwa/e2e/home-race.spec.ts`).

## Capabilities

### New Capabilities

### Modified Capabilities

- `recipe-discovery`: request the `Supper` queue directly on member hydration and feed refresh without requesting categories, and remove `List categories with remaining member candidates`.
- `app-shell-bootstrap`: scope `pendingDiscoveryMemberIds` on voting session snapshots to eligible unvoted `Supper` discovery recipes and drop `/api/discovery/categories` from the startup exclusion list.
- `household-live-updates`: remove the `GET /api/discovery/categories` clause from connected Discovery stream behavior.

## Impact

- **OpenAPI & generated client**: `specs/openapi/paths/discovery.yaml`, `specs/openapi.yaml`, `pwa/src/lib/api/generated/api/discovery/categories/`, `pwa/src/lib/api/generated/api/discovery/index.ts`.
- **Backend (`api/src/RecipeApi/`)**: `Controllers/DiscoveryController.cs`, `Services/DiscoveryService.cs`, `Services/VotingSession.cs`, `api/src/RestClient/05-discovery.rest`, `api/src/RecipeApi.Tests/Services/DiscoveryServiceTests.cs` (plus `VotingSession` unit/integration tests).
- **Frontend & E2E (`pwa/`)**: `src/lib/api/discovery.ts`, `src/store/discoveryStore.ts`, `src/app/(app)/discovery/page.tsx`, `src/app/(app)/discovery/page.test.tsx`, `src/store/discoveryStore.test.ts`, `src/components/common/Navigation.test.tsx`, `src/hooks/useScheduleStream.test.ts`, `e2e/mock-api.ts`, `e2e/discovery.spec.ts`, `e2e/home-race.spec.ts`.

# Design

## Context and Existing Ownership

For motivation and scope, see `proposal.md`. Across the current codebase:

- **Contract & generated client**: `specs/openapi/paths/discovery.yaml` defines `GET /api/discovery/categories`, bundled into `specs/openapi.yaml` and generated into `pwa/src/lib/api/generated/api/discovery/categories/`.
- **API**: `DiscoveryController.GetCategories` (`api/src/RecipeApi/Controllers/DiscoveryController.cs`) delegates to `DiscoveryService.GetAvailableCategoriesAsync` (`api/src/RecipeApi/Services/DiscoveryService.cs`), which runs a `UNION` query across eligible rows. `VotingSession.ReadPendingDiscoveryMemberIdsAsync` (`api/src/RecipeApi/Services/VotingSession.cs`) mirrors that `UNION` predicate by including `(r.Category != null && r.Category != "Supper") ||` alongside `Supper` suitability.
- **PWA**: `pwa/src/lib/api/discovery.ts` exports `getCategories()`, and `pwa/src/store/discoveryStore.ts` maintains `activeCategory` and `setActiveCategory`. In `pwa/src/app/(app)/discovery/page.tsx`, `PINNED_DISCOVERY_CATEGORY = 'Supper'` ignores the result of `getCategories()`, yet `fetchCategories`, `initialize`, `loadNextCategory`, `categoriesRef`, and `categoryIndexRef` still perform serial `getCategories()` calls and multi-category wrap-around loops.

## Decisions and Tradeoffs

1. **Full endpoint and client removal vs. PWA-only removal**:
   - _Chosen_: Remove `GET /api/discovery/categories` from OpenAPI, API, generated Kiota client, `discovery.ts`, `discoveryStore.ts`, and `DiscoveryPage`, and keep `GET /api/discovery?category=Supper` as the direct load call. Keeping a dead endpoint and unused store/client symbols creates contract drift and misleading maintenance surface (and contradicts the product decision against category-based Discovery grouping).
   - _Alternative rejected_: Deleting only the `getCategories()` call in `page.tsx` while leaving `/api/discovery/categories` in OpenAPI/API would preserve an unreferenced endpoint and keep `VotingSession` counting non-`Supper` recipes as pending Discovery cards.
2. **Retain `category` and `cuisine` query parameters on `GET /api/discovery`**:
   - _Chosen_: Keep `GET /api/discovery?category=…&cuisine=…` intact (`DiscoveryController.GetDiscoveryStack` and `DiscoveryService.GetRecipesForDiscoveryAsync`), while the PWA requests `getDiscoveryStack('Supper')`. This keeps the removal tightly bounded and avoids unnecessary churn in `DiscoveryServiceTests` or non-PWA API contract checks.
3. **Align `VotingSession.ReadPendingDiscoveryMemberIdsAsync` with Supper-only Discovery**:
   - _Chosen_: Reuse the same `Supper` suitability rule (`r.SupperSuitable ?? (r.Category == "Supper" || (r.MealTypes != null && r.MealTypes.Contains("Supper")))`, matching `RecipeRotation.Suitable` / `DiscoveryService`) in `VotingSession.ReadPendingDiscoveryMemberIdsAsync` instead of counting `(r.Category != null && r.Category != "Supper")`. Otherwise, an unvoted non-`Supper` recipe would pulse the Discover nav medallion even though `/discovery` shows `"That's a wrap!"`.

## First Observable Slice

The first vertical slice removes `GET /api/discovery/categories` from `specs/openapi/paths/discovery.yaml` (rebundled and regenerated via `task prepare`), removes `DiscoveryController.GetCategories` and `DiscoveryService.GetAvailableCategoriesAsync`, and scopes `VotingSession.ReadPendingDiscoveryMemberIdsAsync` to `Supper`-suitable recipes, verified by API unit/integration tests (`DiscoveryServiceTests` and `VotingSession` pending-member tests) hitting the real EF/PostgreSQL query path. The second slice removes `getCategories()` / `activeCategory` / category-cycling loops in `pwa/src/` and updates `pwa/e2e/mock-api.ts` + Playwright specs so `/discovery` loads `GET /api/discovery?category=Supper` directly on mount, member switch, Pass-the-Phone handoff, SSE invalidation, and refresh.

## State, Concurrency and Recovery

`pwa/src/app/(app)/discovery/page.tsx` relies on `fetchGenerationRef` (superseding stale reads across unmount, member change, and Pass-the-Phone handoff) and `voteRevisionRef` + `pendingVotesRef` (preventing SSE `fillTheGapVersion` rereads from resurrecting cards whose vote POST is still in flight). Simplifying `fetchCategories`, `initialize`, and `refetchCurrentCategory` to call `getDiscoveryStack('Supper')` directly MUST preserve:

- `fetchGenerationRef` guards before applying `setStack` or clearing `isLoading`;
- `voteRevisionRef` and `pendingVotesRef` filtering in `refetchCurrentCategory`;
- `stackIsLoadedRef` gating for SSE invalidation; and
- clean empty-stack transitions (`setStack([])`) without a `loadNextCategory` wrap-around call when the final card is swiped or removed by SSE.

## Compatibility, Rollout and Reversal

- Removing `/api/discovery/categories` changes the OpenAPI contract (`specs/openapi/paths/discovery.yaml` → `specs/openapi.yaml`) and deletes `pwa/src/lib/api/generated/api/discovery/categories/`. Regenerate the Kiota client (`task gen:client` / `task prepare`) and remove the `**/api/discovery/categories` mock route from `pwa/e2e/mock-api.ts` in the same slice so `task gen:client:check` and Playwright route assertions remain consistent.
- Reversal is straightforward (re-adding the read-only `GET /api/discovery/categories` route requires no database schema migration).

# Design

## Context and Existing Ownership

- **Design anchor:** `docs/design/visual-language/designs/recipes-ux-suite.svg` defines the target Era 3 layout across Standard AA, `320px` French reflow, and High Contrast AAA (`data-contrast="high"`), using Lucide `ListFilter` for the header **Filters** button.
- **Coordination with `settings-discovery-status`:** The `/recipes` top header omits the **All / Discovery** toggle (`stack-toggle-discoverable`), while `discoverableOnly` remains inside `RecipeFiltersSheet` (`pwa/src/components/recipes/RecipeFiltersSheet.tsx`) and `/recipes?discoverableOnly=true` entry.
- **Current ownership:**
  - `pwa/src/app/(app)/recipes/experience/RecipesToolbarAndSearch.tsx` renders the top header (`recipes-search-disclosure`, `browse-filter-goto`, `browse-view-stack`/`browse-view-list`, `recycle-bin-entry`) and `#recipes-search-controls` containing the search input and `recipes-search-toolbar` (`mobile-filters-button`, `search-similar-chip-remove`, `recipes-clear-search`).
  - `pwa/src/app/(app)/recipes/experience/useRecipesSearchController.ts`, `useRecipesSearchExecution.ts`, `useRecipesSearchInteractions.ts`, `useRecipesSearchSync.ts`, and `recipesSearchHelpers.ts` manage `similarToRecipeId`, `handleFindSimilar`, `handleRemoveSimilarChip`, and `hasSearchIntent`.
  - `pwa/src/components/recipes/detail/RecipeDetailHeroAndHeader.tsx` renders `action-find-similar`, wired through `RecipeDetailReadingBody.tsx`, `RecipeDetailSheet.tsx`, `RecipesModalsSurface.tsx`, and `RecipesExperience.tsx`.
  - `specs/openapi/schemas/recipes.yaml` (`specs/openapi.yaml`) defines `similarToRecipeId` on `RecipeSearchRequestDto`; `api/src/RecipeApi/Dto/RecipeSearchRequestDto.cs`, `Services/RecipeSearchRanking.cs`, `Services/RecipeSearchService.cs`, and `Services/RecipeSimilarityScorer.cs` implement `similar` search mode and scoring.

## Decisions and Tradeoffs

1. **Contract-first full removal of `similarToRecipeId`:**
   - Remove `similarToRecipeId` from `specs/openapi/schemas/recipes.yaml`, re-bundle `specs/openapi.yaml`, and regenerate the Kiota TypeScript client (`pwa/src/lib/api/generated/`).
   - Remove `SimilarToRecipeId`, `SimilarSearchAsync`, `similar` mode classification, and `RecipeSimilarityScorer` from `api/src/RecipeApi/` rather than leaving a dead backend code path. Update `pwa/e2e/mock-api/` search route to drop `similarToRecipeId` handling.
   - _Tradeoff:_ Any legacy `/recipes?similarTo=<id>` or `/browse-all-stack?similarTo=<id>` URL silently ignores `similarTo` and lands in ordinary Explore instead of returning an error.

2. **Header Filters button (`ListFilter`, `48 × 48 CSS px`) beside Search:**
   - Render `mobile-filters-button` directly beside `recipes-search-disclosure` in the left cluster (`flex items-center gap-1 mr-auto`) of `RecipesToolbarAndSearch.tsx`, keeping `filtersTriggerRef` wired so closing `RecipeFiltersSheet` returns focus to the header button.
   - Use Lucide `ListFilter` (`20px`) inside a `h-12 w-12` (`48 × 48 CSS px`) circular button: `bg-white border-chrome-line text-ink-muted` when `appliedCount === 0`, and tonal Hearth (`bg-terracotta-50 border-hearth-line text-hearth-ink`) + a `>= 12px` numeric badge (`bg-hearth-fill text-cream-100 text-xs font-bold`) when `appliedCount > 0`.
   - _Why `ListFilter` over `SlidersHorizontal` or text-labeled pill:_ Avoids confusion with Settings sliders and fits `320px` single-row header math in both EN and FR (`Search 48 + 4 + Filters 48 + GOTO 48 + 4 + Stack/List 94 + 4 + Recycle 48 = 298px <= 304px` inner width).

3. **Single-row expanded Search bar & non-duplicative active indicators:**
   - Retire the `recipes-search-toolbar` sub-row. Place `recipes-clear-search` (`RotateCcw`, `48 × 48` hit target) inline at the trailing edge of the search input row when `searchActive`, reclaiming ~`56px` above recipe cards.
   - Scope the collapsed Search active marker (`recipes-search-active-marker`) to active text search (`Boolean(query.trim()) && !searchControlsExpanded`), since filter-only searches are now visibly indicated by the always-present header Filters badge.

4. **Detail & URL cleanup:**
   - Remove `action-find-similar` from `RecipeDetailHeroAndHeader.tsx` and `onFindSimilar` from `RecipeDetailReadingBody.tsx`, `RecipeDetailSheet.tsx`, `RecipesModalsSurface.tsx`, and `RecipesExperience.tsx`.
   - Remove `similarTo` / `similarToRecipeId` / `handleFindSimilar` / `handleRemoveSimilarChip` from `pwa/src/app/(app)/recipes/experience/*` and `pwa/src/app/(app)/browse-all-stack/page.tsx`, plus `recipes.findSimilar` and `recipes.similar` from `pwa/src/locales/en/recipes.json` and `pwa/src/locales/fr/recipes.json`.

## First Observable Slice

1. **Slice 1 (Contract + Backend):** Remove `similarToRecipeId` from `specs/openapi/schemas/recipes.yaml`, bundle `specs/openapi.yaml`, regenerate `pwa/src/lib/api/generated/`, and remove `SimilarToRecipeId` / `SimilarSearchAsync` / `RecipeSimilarityScorer` from `api/src/RecipeApi/` with updated search unit and integration tests.
2. **Slice 2 (PWA Find Similar Removal):** Remove `action-find-similar`, `onFindSimilar`, `search-similar-chip-remove`, `?similarTo=` handling, and `recipes.findSimilar` / `recipes.similar` locale keys, verified by updated Vitest suites.
3. **Slice 3 (Header Filters + Single-Row Search):** Move `mobile-filters-button` (`ListFilter`) beside `recipes-search-disclosure`, retire `recipes-search-toolbar`, add inline `recipes-clear-search`, and verify with Vitest, `visual-contract.test.ts`, and Playwright E2E (`unified-recipes.spec.ts` + `assertCookbookVisualA11y` in Standard AA and High Contrast AAA, EN & FR, `320px` single-row reflow).

## Compatibility, Rollout and Reversal

- **Contract compatibility:** Removing `similarToRecipeId` from `RecipeSearchRequestDto` is a clean contract removal because the PWA is the sole consumer and is updated in the same change.
- **URL compatibility:** Legacy `?similarTo=` query parameters on `/recipes` and `/browse-all-stack` are ignored gracefully so old bookmarks open `/recipes` Explore without errors.

## User Experience

- **1-tap Filters & focus return:** Filters is always 1 tap away beside Search with a clear numeric count badge (`aria-label` in EN/FR); dismissing `RecipeFiltersSheet` returns focus to `filtersTriggerRef` on the header button.
- **Reading density:** Removing `action-find-similar` brings `Ingredients` ~`60px` higher on `RecipeDetailSheet`, while retiring `recipes-search-toolbar` brings recipe cards ~`56px` higher when Search is expanded.
- **Accessibility & Contrast:** All header buttons preserve `>= 48 × 48 CSS px` targets, `focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body`, and dual-mode Standard AA / High Contrast AAA semantic tokens.

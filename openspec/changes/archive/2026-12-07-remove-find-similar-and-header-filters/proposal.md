# Proposal

## Why

In `RecipeDetailSheet`, the **Find Similar** button (`action-find-similar`) sits directly between the recipe overview and `Ingredients`, pushing ingredients down on mobile and routing households into a dedicated `similar` search mode (`Similar ×` chip, `?similarTo=`, `similarToRecipeId`, `RecipeSimilarityScorer`) that is being retired from What's For Supper. Meanwhile, in `/recipes`, the **Filters** button (`mobile-filters-button`) is hidden inside the collapsed `#recipes-search-controls` drawer, forcing two taps to filter recipes and hiding active filter counts behind a generic search dot even after the top-toolbar **All / Discovery** toggle is removed by `settings-discovery-status`.

## Outcome and Scope

Households can open **Filters** directly from the `/recipes` top header in one tap beside **Search** (using the Lucide `ListFilter` icon with a visible active count badge), use a single-row expanded search input with inline clear, and read `RecipeDetailSheet` without **Find Similar** anywhere in the app, API, or URL surface, matching `docs/design/visual-language/designs/recipes-ux-suite.svg`.

**Out of scope:**

- Re-adding or altering the top-toolbar **All / Discovery** toggle removal (owned by `settings-discovery-status`).
- Changing `RecipeFiltersSheet` filter options, vocabulary, or ranking outside retiring `similar` mode.
- Altering `RecipeDetailSheet` toolbar order (`Cook · GOTO · Share · ••• · Close`), `Rating → Notes → Ask the Family` order, or planning dock actions.

## What Changes

- **BREAKING** Remove **Find Similar** end-to-end across What's For Supper:
  - Remove `action-find-similar` and `onFindSimilar` from `RecipeDetailSheet` and its overview (`pwa/src/components/recipes/detail/RecipeDetailHeroAndHeader.tsx`, `RecipeDetailReadingBody.tsx`, `RecipeDetailSheet.tsx`).
  - Remove the `Similar ×` chip (`search-similar-chip-remove`), `?similarTo=` URL handling on `/recipes` and `/browse-all-stack`, `similarToRecipeId` search state, and `recipes.findSimilar` / `recipes.similar` EN/FR locale keys.
  - Remove `similarToRecipeId` from `RecipeSearchRequestDto` (`specs/openapi/schemas/recipes.yaml`, `specs/openapi.yaml`, regenerated Kiota client) and retire `SimilarSearchAsync` / `similar` mode classification / `RecipeSimilarityScorer` from `api/src/RecipeApi/`.
- Move **Filters** (`mobile-filters-button`) out of `#recipes-search-controls` into the `/recipes` top header directly beside **Search** (`recipes-search-disclosure`) as a `48 × 48 CSS px` circular `ListFilter` icon button with tonal Hearth active state and a `>= 12px` numeric badge when `appliedCount > 0`, fitting on a single row at `320px` in both English and French.
- Collapse `#recipes-search-controls` to a single-row search input with an inline trailing **Clear search and browse** (`RotateCcw`) icon button, retiring the `recipes-search-toolbar` sub-row.

## Capabilities

### New Capabilities

<!-- None: both behaviors belong to existing `recipe-library` and `recipe-search` capabilities. -->

### Modified Capabilities

- `recipe-library`: Remove `Expose Find Similar without opening a menu` and remove `similarTo` / Similar handling from `Redirect legacy Browse entry with supplied context`.
- `recipe-search`: Remove `Enter Similar from loaded detail` and `Rank Similar using source recipe facts with lexical recovery`; update search entry, submission, recovery, strict-mode ranking/continuation, disclosure/active-indicator, explicit clear, and header Filters placement requirements.

## Impact

- **OpenAPI & Generated Client:** `specs/openapi/schemas/recipes.yaml`, `specs/openapi.yaml`, `pwa/src/lib/api/generated/`.
- **Backend API & Tests:** `api/src/RecipeApi/Dto/RecipeSearchRequestDto.cs`, `api/src/RecipeApi/Services/RecipeSearchRanking.cs`, `api/src/RecipeApi/Services/RecipeSearchService.cs`, `api/src/RecipeApi/Services/RecipeSimilarityScorer.cs` (deleted), `api/src/RecipeApi.Tests/Services/RecipeSimilarityScorerTests.cs`, `api/src/RecipeApi.Tests/Integration/RecipeLexicalSearchPostgresTests.Similar.cs`.
- **PWA UI, State & Locales:** `pwa/src/components/recipes/detail/RecipeDetailHeroAndHeader.tsx`, `pwa/src/components/recipes/detail/RecipeDetailReadingBody.tsx`, `pwa/src/components/recipes/RecipeDetailSheet.tsx`, `pwa/src/app/(app)/recipes/RecipesExperience.tsx`, `pwa/src/app/(app)/recipes/experience/*`, `pwa/src/app/(app)/browse-all-stack/page.tsx`, `pwa/src/locales/en/recipes.json`, `pwa/src/locales/fr/recipes.json`.
- **Verification & Mocks:** `pwa/e2e/mock-api/`, `pwa/e2e/unified-recipes.spec.ts`, Vitest suites (`RecipeDetailSheet.*.test.tsx`, `recipes/page.*.test.tsx`, `browse-all-stack/page.test.tsx`), `visual-contract.test.ts`, and `visual-a11y-contract.ts`.

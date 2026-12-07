# Tasks

## 1. Expand meal-type contract and API support (13 meal types)

**Outcome and scenarios:** `GET /api/recipes/search/filters` returns all 13 meal types (`Supper`, `Lunch`, `Breakfast`, `Dessert`, `Brunch`, `Snack`, `Sides`, `Appetizer`, `Beverage`, `Celebration`, `Holiday`, `Tradition`, `Party`), recipe editing/normalization accepts all 13 values, and `POST /api/recipes/search` filters by any of them (`recipe-search` / `Expose supported shortcut and grouped controls`, `recipe-editing` / `Initialize meal-type choices`).
**Owners and boundaries:** OpenAPI partials (`specs/openapi/schemas/recipes.yaml`, `specs/openapi/schemas/schedule.yaml`, `specs/openapi/paths/recipes.yaml`), generated Kiota client (`pwa/src/lib/api/generated/`), `RecipeApi` (`MealTypeMapping.cs`, `RecipeSearchFilterDiscoveryDto.cs`, `CategorizeRecipeProcessor.cs`), and E2E mock (`pwa/e2e/mock-api.ts`).
**Dependencies and prerequisites:** Approved `proposal.md`, delta specs, and `design.md`.
**Acceptance boundary:** Real `RecipeApi` controller/service/database seam via `RecipeApi.Tests`, OpenAPI bundle + Kiota client parity check (`task gen:client:check`), and schema-compliant mock handler update in `pwa/e2e/mock-api.ts`.

- [x] 1.1 Update OpenAPI partials (`specs/openapi/schemas/recipes.yaml`, `specs/openapi/schemas/schedule.yaml`, `specs/openapi/paths/recipes.yaml`) with the 13 meal types, run `task gen:client` to bundle `specs/openapi.yaml` and regenerate `pwa/src/lib/api/generated/`, and verify `pwa/src/lib/api/filter-discovery-contract.test.ts` passes.
- [x] 1.2 Add/update tests in `api/src/RecipeApi.Tests/` asserting `GET /api/recipes/search/filters` returns all 13 `mealTypes` in primary-then-secondary order and `MealTypeMapping.Normalize` + `RecipeSearchPredicate` accept and filter `Celebration`, `Holiday`, `Tradition`, and `Party`; run `dotnet test` to observe the red failure before implementation.
- [x] 1.3 Update `api/src/RecipeApi/Services/MealTypeMapping.cs`, `api/src/RecipeApi/Dto/RecipeSearchFilterDiscoveryDto.cs`, `api/src/RecipeApi/Services/Processors/CategorizeRecipeProcessor.cs`, and `pwa/e2e/mock-api.ts` (`GET /api/recipes/search/filters` handler), then run `dotnet test` and `task gen:client:check` to confirm green parity.

## 2. Search "All meal types" expansion and recipe detail edit choices

**Outcome and scenarios:** The Search Filters chooser displays `Supper`, `Lunch`, `Breakfast`, and `Dessert` initially, hides the 9 secondary meal types (`Brunch`, `Snack`, `Sides`, `Appetizer`, `Beverage`, `Celebration`, `Holiday`, `Tradition`, `Party`) behind `"All meal types"`, and keeps any selected secondary meal type visible when collapsed; recipe detail edit mode offers all 13 meal-type choices (`recipe-search` / `Select and collapse secondary meal type`, `recipe-editing` / `Initialize meal-type choices`).
**Owners and boundaries:** `pwa/src/components/recipes/RecipeFiltersSheet.tsx`, `pwa/src/components/recipes/detail/useRecipeDraftReconciliation.ts`, `pwa/src/locales/en/common.json`, `pwa/src/locales/fr/common.json`.
**Dependencies and prerequisites:** Slice 1 (`pwa/src/lib/api/generated/` updated with all 13 `UpdateRecipeDto_mealTypes` and `RecipeSearchFilterDiscoveryDto` values).
**Acceptance boundary:** Component/unit tests in `pwa/src/components/recipes/RecipeFiltersSheet.test.tsx`, `pwa/src/components/recipes/RecipeDetailSheet.test.tsx`, and `pwa/src/locales/locale-integrity.test.ts` (plus mock-backed E2E search filter coverage if applicable).

- [x] 2.1 Add/update Vitest cases in `pwa/src/components/recipes/RecipeFiltersSheet.test.tsx` (4 primary chips visible initially, 9 secondary chips hidden until `"All meal types"` is expanded, selected secondary chip remains visible after collapse, Clear filters clears secondary selections) and `pwa/src/components/recipes/RecipeDetailSheet.test.tsx` (13 offered meal-type pills in edit mode); run `npm --prefix pwa test -- src/components/recipes/RecipeFiltersSheet.test.tsx src/components/recipes/RecipeDetailSheet.test.tsx` and observe red failure.
- [x] 2.2 Implement the `"All meal types"` `<Disclosure>` expansion in `pwa/src/components/recipes/RecipeFiltersSheet.tsx`, update `MEAL_TYPE_OPTIONS` in `pwa/src/components/recipes/detail/useRecipeDraftReconciliation.ts`, and add `recipes.filterMeal*` + disclosure translations in `pwa/src/locales/en/common.json` and `pwa/src/locales/fr/common.json`.
- [x] 2.3 Run `npm --prefix pwa test -- src/components/recipes/RecipeFiltersSheet.test.tsx src/components/recipes/RecipeDetailSheet.test.tsx src/locales/locale-integrity.test.ts src/lib/api/filter-discovery-contract.test.ts` and confirm all checks pass green.

## 3. Final Integration and Verification

- [x] 3.1 Reconcile scenario acceptance and red/green evidence across `recipe-search` and `recipe-editing`, review the complete task-owned diff, and run `task verify` with the reviewed changed-path set.

# Design

## Context and Existing Ownership

- **Meal-type validation & normalization**: `api/src/RecipeApi/Services/MealTypeMapping.cs` (`ValidMealTypes`) owns the canonical meal-type list used by import, backup/restore, and normalization. Currently it holds 9 values (`Breakfast`, `Brunch`, `Snack`, `Lunch`, `Supper`, `Sides`, `Dessert`, `Appetizer`, `Beverage`).
- **Search filter discovery**: `api/src/RecipeApi/Dto/RecipeSearchFilterDiscoveryDto.cs` (`FixedMealTypes`) and `api/src/RecipeApi/Controllers/RecipeController.cs` serve `GET /api/recipes/search/filters`. Currently `FixedMealTypes` only returns `["Supper", "Lunch", "Breakfast", "Dessert"]`.
- **Search filtering**: `api/src/RecipeApi/Services/RecipeSearchPredicate.cs` filters `r.meal_types` case-insensitively with `ANY(@mealTypes)`, so any value stored in `r.meal_types` is already queryable once exposed in the UI and OpenAPI contract.
- **AI recipe categorization**: `api/src/RecipeApi/Services/Processors/CategorizeRecipeProcessor.cs` lists allowed meal types in its classification prompt and fallback options.
- **OpenAPI & generated client**: `specs/openapi/schemas/recipes.yaml`, `specs/openapi/schemas/schedule.yaml`, and `specs/openapi/paths/recipes.yaml` bundle into `specs/openapi.yaml`, from which `pwa/src/lib/api/generated/` is generated.
- **Frontend**:
  - `pwa/src/components/recipes/detail/useRecipeDraftReconciliation.ts` (`MEAL_TYPE_OPTIONS`) drives the edit-mode pill board in `pwa/src/components/recipes/detail/RecipeEditorMetadataFields.tsx`.
  - `pwa/src/components/recipes/RecipeFiltersSheet.tsx` drives the Search Filters chooser, where Shortcuts, Focus, and Cuisine already use `<Disclosure>` (`"More filters"`, `"All Main choices"`, `"All cuisines"`) and retain selected secondary items when collapsed.
  - `pwa/src/locales/en/common.json` and `pwa/src/locales/fr/common.json` supply `recipes.filterMeal*` translations.

## Decisions and Tradeoffs

1. **Primary vs. secondary split in `RecipeFiltersSheet.tsx`**:
   - Keep `PRIMARY_MEAL_TYPES = ['Supper', 'Lunch', 'Breakfast', 'Dessert']` always visible initially, matching the current 4 chips so everyday searches stay uncluttered.
   - Derive secondary meal types as any value in `mealTypes` not in `PRIMARY_MEAL_TYPES` (preserving API order: `Brunch`, `Snack`, `Sides`, `Appetizer`, `Beverage`, `Celebration`, `Holiday`, `Tradition`, `Party`).
   - Show secondary chips when `mealExpanded` is `true` **or** when included in `draftFilters.mealTypes`, matching `cuisineVisible` and `existingVisible`.
   - _Alternative_: Hardcode a split in `RecipeSearchFilterDiscoveryDto` (`promoted`/`all` like cuisines). Rejected because meal types are a small fixed vocabulary of 13 items rather than a materialized dynamic list; keeping `mealTypes` as a flat `string[]` avoids unnecessary DTO churn while preserving `RecipeSearchFilterDiscoveryDto` compatibility.

2. **Localization of all 13 meal types**:
   - Add `recipes.filterMeal*` keys in `pwa/src/locales/en/common.json` and `pwa/src/locales/fr/common.json` for `Brunch`, `Snack`, `Sides`, `Appetizer`, `Beverage`, `Celebration`, `Holiday`, `Tradition`, and `Party` (e.g., FR: `Brunch`, `Collation`, `Accompagnements`, `Entrée`, `Boisson`, `Célébration`, `Fêtes`, `Tradition`, `Fête`), plus the `"All meal types"` disclosure label.

3. **Supper course-role derivation unchanged**:
   - `ScheduleService.Dishes.cs` (`DeriveRole`) and `pwa/src/lib/planner/supperPlan.ts` (`deriveDishRole`) check `Sides`, `Dessert`, `Appetizer`, `Beverage` and default all other meal types to `main`. Keeping this unchanged means a holiday roast tagged `Celebration` or `Holiday` defaults to `main`, while a holiday pie tagged `Dessert` + `Holiday` remains `dessert`.

## First Observable Slice

End-to-end support for the expanded meal-type vocabulary:

1. Update OpenAPI partials (`specs/openapi/schemas/recipes.yaml`, `specs/openapi/schemas/schedule.yaml`, `specs/openapi/paths/recipes.yaml`), bundle `specs/openapi.yaml`, and regenerate the Kiota client (`task gen:client`).
2. Update `MealTypeMapping.ValidMealTypes`, `RecipeSearchFilterDiscoveryDto.FixedMealTypes`, and `CategorizeRecipeProcessor.cs`, verified by `RecipeApi.Tests` (filter discovery response + search predicate + meal-type normalization).
3. Update `pwa/e2e/mock-api.ts` filter discovery payload, `MEAL_TYPE_OPTIONS`, `RecipeFiltersSheet.tsx` `"All meal types"` disclosure, and `en`/`fr` locale files, verified by Vitest (`RecipeFiltersSheet.test.tsx`, `RecipeDetailSheet.test.tsx`, `locale-integrity.test.ts`).

## Compatibility, Rollout and Reversal

- Additive enum expansion only; no database schema migration is required because `recipes.meal_types` is `text[]` without a restrictive check constraint on enum values.
- Existing recipes with any of the 9 prior meal types remain valid and searchable.

## User Experience

- In `RecipeFiltersSheet.tsx`, the Meal section renders the 4 primary chips initially and a `"All meal types"` `<Disclosure>` button with `aria-expanded` and `aria-controls="more-meal-filters"` when secondary meal types exist.
- Selecting any secondary meal type (e.g., `Celebration`) and collapsing `"All meal types"` keeps that selected chip visible in the Meal group, matching Cuisine and Shortcuts behavior.

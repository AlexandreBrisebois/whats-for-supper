# Proposal

## Why

Recipe editing currently supports nine meal types (`Breakfast`, `Brunch`, `Snack`, `Lunch`, `Supper`, `Sides`, `Dessert`, `Appetizer`, `Beverage`), while Search filter discovery (`RecipeSearchFilterDiscoveryDto.FixedMealTypes` and `RecipeFiltersSheet.tsx`) only exposes four (`Supper`, `Lunch`, `Breakfast`, `Dessert`), leaving recipes tagged with the other five meal types unreachable from Search meal-type filters. In addition, household members have no generic way to tag and search for seasonal or milestone meals (such as Christmas, Thanksgiving, birthdays, or anniversaries) without tying them to a specific holiday name.

## Outcome and Scope

Household members can tag recipes with all 13 meal types—the existing 9 plus 4 new generic occasion/holiday meal types (`Celebration`, `Holiday`, `Tradition`, `Party`)—and filter by any of them in Search. In the Search Filters chooser, the 4 primary meal types (`Supper`, `Lunch`, `Breakfast`, `Dessert`) remain visible initially, while the remaining 9 secondary meal types are collapsed behind an `"All meal types"` disclosure control (matching the existing Cuisine expansion pattern, so any selected secondary meal types stay visible even when collapsed).

Exclusions:

- Does not change `supper-dishes` course-role derivation (`Sides`, `Dessert`, `Appetizer`, `Beverage` keep their specific roles; all other meal types including the 4 new ones continue to derive `main` when used alone).
- Does not change `/api/discovery` queue semantics beyond accepting any valid meal type.

## What Changes

- Expand the canonical meal-type vocabulary from 9 to 13 values by adding `Celebration`, `Holiday`, `Tradition`, and `Party`.
- Expose all 13 meal types in `GET /api/recipes/search/filters` (`RecipeSearchFilterDiscoveryDto.FixedMealTypes`), ordered with the 4 primary values first (`Supper`, `Lunch`, `Breakfast`, `Dessert`) followed by the 9 secondary values (`Brunch`, `Snack`, `Sides`, `Appetizer`, `Beverage`, `Celebration`, `Holiday`, `Tradition`, `Party`).
- Update the Search Filters chooser (`RecipeFiltersSheet.tsx`) to display the 4 primary meal types initially and place the 9 secondary meal types behind an `"All meal types"` disclosure toggle, keeping any selected secondary meal type visible when collapsed.
- Update Recipe detail edit mode (`MEAL_TYPE_OPTIONS`) and AI recipe categorization (`CategorizeRecipeProcessor`) to include the 4 new meal types.
- Add English and French locale labels (`recipes.filterMeal*`) for all 9 secondary meal types.

## Capabilities

### New Capabilities

<!-- None: this change extends existing recipe-search and recipe-editing capabilities. -->

### Modified Capabilities

- `recipe-search`: Expose all 13 meal types in the Search Filters chooser, keeping `Supper`, `Lunch`, `Breakfast`, and `Dessert` visible initially and hiding the remaining 9 (`Brunch`, `Snack`, `Sides`, `Appetizer`, `Beverage`, `Celebration`, `Holiday`, `Tradition`, `Party`) behind `"All meal types"` unless selected.
- `recipe-editing`: Expand the offered meal-type choices in recipe detail edit mode to include `Celebration`, `Holiday`, `Tradition`, and `Party` alongside the existing 9 choices.

## Impact

- OpenAPI partials & bundle: `specs/openapi/schemas/recipes.yaml`, `specs/openapi/schemas/schedule.yaml`, `specs/openapi/paths/recipes.yaml`, `specs/openapi.yaml`, and generated client `pwa/src/lib/api/generated/`.
- Backend: `api/src/RecipeApi/Services/MealTypeMapping.cs`, `api/src/RecipeApi/Dto/RecipeSearchFilterDiscoveryDto.cs`, `api/src/RecipeApi/Services/Processors/CategorizeRecipeProcessor.cs`, and `api/src/RecipeApi.Tests/`.
- Frontend & mocks: `pwa/src/components/recipes/RecipeFiltersSheet.tsx`, `pwa/src/components/recipes/detail/useRecipeDraftReconciliation.ts`, `pwa/src/locales/en/common.json`, `pwa/src/locales/fr/common.json`, `pwa/e2e/mock-api.ts`, and unit/E2E tests.

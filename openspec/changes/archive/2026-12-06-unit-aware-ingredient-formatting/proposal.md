# Proposal

## Why

Scaled and derived ingredient quantities are currently formatted without regard to their measurement unit across all views:

- Recipe detail, Home (`TonightMenuCard`), Cook's Mode (ingredient list and inline cooking steps), Hosting, Quick Find, Share bundles, and package capacities format scaled or unannotated quantities as whole/mixed fractions (for example, `62 1/2 ml` or `166 2/3 g` instead of `62.5 ml` or `166.67 g`), because `StructuredRecipeContentStore.Format` and `ingredientProjectionText` always emit or reduce fractions.
- Conversely, the Grocery List (`formatQuantityHint` in `pwa/src/components/planner/grocery-list/helpers.ts`) formats every unit as a decimal (for example, `(0.5 cup)` or `(1.333 cup)` instead of `(1/2 cup)` or `(1 1/3 cup)`).

Cooks expect metric units (`mg`, `g`, `kg`, `ml`, `cl`, `dl`, `l`/`L`) to appear as clean decimals and imperial culinary or count units (`cup`, `tbsp`, `tsp`, `oz`, `lb`, `cloves`, `cans`, etc.) to appear as reduced whole/mixed fractions.

## Outcome and Scope

- **Observable outcome**: Every ingredient-displaying view in the application formats scaled and fallback quantities according to the ingredient's unit:
  - **Metric units** (`mg`, `g`, `kg`, `ml`, `cl`, `dl`, `l`/`L` and their English/French full and plural forms) render as decimals with **up to 2 decimal places** and no trailing zeros (whole integers render without `.0`).
  - **Imperial / culinary & count units** (`cup`/`tasse`, `tsp`/`c. à thé`, `tbsp`/`c. à soupe`, `oz`, `fl oz`, `lb`, `pt`, `qt`, `gal`, `piece`, `clove`, `can`, `jar`, `pkg`, `slice`, `pinch`, `bunch`, `head`, `sprig`, `stalk`, `leaf`, and unknown non-metric units) render as reduced whole or mixed fractions.
  - **Ranges** (`min–max`) apply the same unit-aware rule to both endpoints.
  - **Saved `amountText`**: Unscaled original lines preserve author-entered `amountText` verbatim when present; unit-aware formatting applies whenever `amountText` is `null` or a quantity is scaled.
  - **Unitless quantities**: Recipe/cooking projections preserve existing fraction formatting for scaled unitless amounts; Grocery List preserves existing decimal/range formatting for unitless rows (`(0.5)`, `(2–3)`, `(0)`).
- **Exclusions**:
  - Exact underlying rational arithmetic (`QuantityMath`, `GroceryObservation`, `ExactQuantity`) and persisted `amount` / `amountText` values do not change.
  - No OpenAPI schema, Kiota client, or PostgreSQL database schema changes are required.

## What Changes

- Introduce unit-aware display formatting in the backend canonical formatter (`GroceryUnit`, `StructuredRecipeContentStore`, `SupperIngredientProjection`, `CookingStepProjection`, `DeclaredPackagePresentation`), which automatically propagates to `RecipeMapper` and `RecipeShareBundleService`.
- Introduce a shared frontend unit-aware formatter (`pwa/src/lib/ingredient-unit-format.ts`) used by `ingredientProjectionText`, the recipe inline editor fallback (`ingredient-draft.ts`), and the Grocery List (`formatQuantityHint` in `pwa/src/components/planner/grocery-list/helpers.ts`).
- Update the E2E mock projection (`pwa/e2e/cooking-step-projection.ts`) to match the same unit-aware formatting rules.

## Capabilities

### New Capabilities

- None. Existing capabilities already own ingredient projection, cooking step projection, and grocery list display.

### Modified Capabilities

- `supper-servings`: Add unit-aware display formatting rules for scaled, package-capacity, and fallback ingredient quantities across recipe projections (metric decimals up to 2 decimal places vs. imperial/count mixed fractions, preserving exact underlying math and saved `amountText`).
- `cooking`: Add unit-aware display formatting rules for scaled inline cooking-step quantities in `instructionProjection` (metric decimals up to 2 decimal places vs. imperial/count mixed fractions).
- `grocery-shopping`: Modify `Show trusted grocery amounts without inventing units` so imperial culinary units render as reduced whole/mixed fractions, metric units round to up to 2 decimal places without trailing zeros, and unitless rows retain existing decimal/range formatting.

## Impact

- **Backend**: `api/src/RecipeApi/Services/GroceryUnit.cs`, `api/src/RecipeApi/Services/StructuredRecipeContentStore.cs`, `api/src/RecipeApi/Services/SupperIngredientProjection.cs`, `api/src/RecipeApi/Services/CookingStepProjection.cs`, `api/src/RecipeApi/Services/DeclaredPackagePresentation.cs`.
- **Frontend**: `pwa/src/lib/ingredient-unit-format.ts` (new), `pwa/src/lib/ingredient-presentation.ts`, `pwa/src/lib/recipes/ingredient-draft.ts`, `pwa/src/components/planner/grocery-list/helpers.ts`.
- **E2E Mocks & Tests**: `pwa/e2e/cooking-step-projection.ts`, `api/src/RecipeApi.Tests/`, and `pwa/src/**/*.test.ts(x)`.
- **Contracts**: No OpenAPI (`specs/openapi.yaml`) or database migration impact; wire types (`GroceryScalar`, `GroceryRange`, `IngredientProjectionLineDto.displayText`) remain unchanged.

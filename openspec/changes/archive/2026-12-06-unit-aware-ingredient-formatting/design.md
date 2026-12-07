# Design

## Context and Existing Ownership

Refer to `proposal.md` for motivation and scope, and the delta specs under `specs/` for observable formatting requirements.

Current quantity-formatting ownership is split across three layers, all of which are currently unit-blind:

1. **Backend canonical formatting & projections**:
   - `api/src/RecipeApi/Services/GroceryUnit.cs` already owns normalized unit recognition (`g`, `kg`, `mg`, `ml`, `cl`, `dl`, `l`, `cup`, `tsp`, `tbsp` with English and French variants).
   - `api/src/RecipeApi/Services/StructuredRecipeContentStore.cs` (`Format`, `FormatRaw`, `MixedScalar`, `Render`) always formats `GroceryQuantity` as reduced mixed fractions (`MixedScalar`) or raw fractions (`Scalar`).
   - `api/src/RecipeApi/Services/SupperIngredientProjection.cs` builds `IngredientProjectionLineDto.DisplayText` via `StructuredRecipeContentStore.Format(quantity)` without passing `row.Unit?.Text`.
   - `api/src/RecipeApi/Services/CookingStepProjection.cs` renders inline scaled step quantities via `StructuredRecipeContentStore.Render(row with { Amount = scaled, AmountText = null, Description = "" })`.
   - `api/src/RecipeApi/Services/DeclaredPackagePresentation.cs` formats package capacity via `StructuredRecipeContentStore.FormatRaw(package.Capacity.Amount)`.
   - `api/src/RecipeApi/Services/Recipes/RecipeMapper.cs` and `api/src/RecipeApi/Services/Recipes/RecipeShareBundleService.cs` delegate unscaled rendering to `StructuredRecipeContentStore.Render`.
2. **Frontend presentation & editor**:
   - `pwa/src/lib/ingredient-presentation.ts` (`ingredientProjectionText`) reduces any leading fraction token in `displayText` via `reduceLeadingFractionText` and falls back to `Intl.NumberFormat` when `displayText` is absent.
   - `pwa/src/lib/recipes/ingredient-draft.ts` (`quantityText`) falls back to raw `n/d` when `row.amountText` is `null`.
   - `pwa/src/components/planner/grocery-list/helpers.ts` (`formatQuantityHint`) always formats `GroceryLineItemDto.quantity` as a decimal (`toFixed(3)`), regardless of `unitText`.
3. **E2E mock boundary**:
   - `pwa/e2e/cooking-step-projection.ts` mirrors `SupperIngredientProjection` and `CookingStepProjection` using `mixedAmountText` and `amountText`.

## Decisions and Tradeoffs

### 1. Single Unit Classification Rule (`UsesDecimalDisplay` / `isMetricUnit`)

- **Decision**: Extend `api/src/RecipeApi/Services/GroceryUnit.cs` with `internal static bool UsesDecimalDisplay(string? raw)` (normalizing Unicode FormC, trimming, collapsing whitespace, and lowercasing), and mirror the exact unit table in a new frontend module `pwa/src/lib/ingredient-unit-format.ts` (shared by `ingredient-presentation.ts`, `ingredient-draft.ts`, `helpers.ts`, and `pwa/e2e/cooking-step-projection.ts`).
- **Metric set**: `mg`, `g`, `kg`, `ml`, `cl`, `dl`, `l` plus their English/French full and plural names (`milligram(s)`, `milligramme(s)`, `gram(s)`, `gramme(s)`, `kilogram(s)`, `kilogramme(s)`, `milliliter(s)`, `millilitre(s)`, `centiliter(s)`, `centilitre(s)`, `deciliter(s)`, `decilitre(s)`, `liter(s)`, `litre(s)`).
- **Imperial / culinary set (for Grocery List fraction display)**: `cup(s)`, `tasse(s)`, `tsp`, `tsp.`, `tsps`, `teaspoon(s)`, `c. à thé`, `cuillère(s) à thé`, `cuillerée(s) à thé`, `tbsp`, `tbsp.`, `tbsps`, `tablespoon(s)`, `c. à soupe`, `cuillère(s) à soupe`, `cuillerée(s) à soupe`, `oz`, `fl oz`, `lb`, `lbs`, `pound(s)`, `pt`, `pint(s)`, `qt`, `quart(s)`, `gal`, `gallon(s)`.
- **Tradeoff**: Keeping a pure, stateless unit classifier in `GroceryUnit` and `pwa/src/lib/ingredient-unit-format.ts` avoids adding new fields to `RecipeUnitDto` or `specs/openapi.yaml`, keeping the wire contract and database schema completely unchanged.

### 2. Exact `BigInteger` / `BigInt` Decimal Rounding (Up to 2 Decimal Places)

- **Decision**: Implement `DecimalScalar(GroceryRational value)` in `StructuredRecipeContentStore.cs` (using `System.Numerics.BigInteger`) and `formatDecimalRational(n, d)` in `pwa/src/lib/ingredient-unit-format.ts` (using `BigInt`), rounding half-away-from-zero (`MidpointRounding.AwayFromZero`) to 2 decimal places (`scaled = (n * 100 + d / 2) / d`), then stripping trailing `.00` / trailing `0`.
- **Why not `double`?** `GroceryRational` operands can be up to 38 digits (`QuantityMath` bound), and `double` introduces binary floating-point representation drift (e.g., `0.1 + 0.2`) and precision loss. `BigInteger`/`BigInt` arithmetic is exact, deterministic across C# and TypeScript, and cannot overflow.
- **Alternative rejected**: Per-unit variable precision (1 decimal for `g`/`ml`, 2 for `kg`/`l`). The user chose a uniform **up to 2 decimals** rule across all metric units, which is simpler to predict and test.

### 3. Preservation of Saved `amountText` and Unitless Contexts

- **Decision**:
  - `StructuredRecipeContentStore.Render(row)` continues to prefer `row.AmountText` when non-null (so unscaled original lines preserve author notation like `0.50` or `⅓`), and passes `row.Unit?.Text` to `Format(row.Amount, row.Unit?.Text)` when `AmountText` is `null` or when projections pass `AmountText = null` for scaled values.
  - `DeclaredPackagePresentation.Append` passes `package.Capacity.Unit.Text` when formatting `package.Capacity.Amount` so metric package capacities (`3/2 L`) format as `1.5 L` while keeping non-metric capacities exact.
  - `ingredientProjectionText` in `pwa/src/lib/ingredient-presentation.ts` only applies `reduceLeadingFractionText` when `!isMetricUnit(line.unitText)`; for metric `displayText` that still contains a leading fraction (or fallback `line.quantity`), it formats as decimal up to 2 places.
  - `formatQuantityHint` in `pwa/src/components/planner/grocery-list/helpers.ts` formats metric and unitless rows with `formatDecimalRational` (up to 2 decimal places, no trailing zeros) and imperial culinary units (`isImperialCulinaryUnit(unitText)`) with `formatMixedRational` (reduced whole/mixed fractions).

### 4. Correctness Properties

1. **Exact Rational Preservation**: For any `RecipeIngredientLineDto` or `GroceryLineItemDto`, changing display formatting SHALL NOT alter `QuantityMath` outputs, `GroceryObservation.Quantity`, `GroceryLineItemDto.ExactQuantity`, or persisted `StructuredContent`.
2. **Rounding & Trailing-Zero Invariant**: For any positive rational `n / d` with a metric unit, `DecimalScalar(n, d)` produces `q` (integer) when `(n * 100 + d / 2) / d % 100 == 0`, or `q.d1` / `q.d1d2` with `d2 != '0'` otherwise.
3. **Bilingual Equivalence**: Metric and imperial English/French unit aliases (`g`/`gramme`, `ml`/`millilitre`, `cup`/`tasse`, `tbsp`/`c. à soupe`, `tsp`/`c. à thé`) classify identically in C# (`GroceryUnit`), TypeScript (`ingredient-unit-format.ts`), and E2E mocks (`cooking-step-projection.ts`).

## First Observable Slice

The tracer bullet exercises the full read-projection path for a scaled recipe with both metric (`ml`, `g`) and imperial (`cup`) ingredients:

1. **Entry point**: `SupperIngredientProjection.Read(recipe, target)` in `api/src/RecipeApi/Services/SupperIngredientProjection.cs`.
2. **Affected owners**: `GroceryUnit.UsesDecimalDisplay` → `StructuredRecipeContentStore.Format(quantity, row.Unit?.Text)` → `IngredientProjectionLineDto.DisplayText` → `pwa/src/lib/ingredient-presentation.ts` (`ingredientProjectionText`).
3. **Observable result**: Scaling a 2-serving recipe with `125 ml milk` and `1 cup flour` to 3 servings produces `187.5 ml milk` and `1 1/2 cup flour` across backend tests (`CanonicalRecipeReadTests.ExactDisplay`), frontend presentation tests (`ingredient-presentation.test.ts`), and E2E mock parity (`structured-exact-display-mock.test.ts`).

## Compatibility, Rollout and Reversal

- No database migrations, OpenAPI contract changes, or feature flags are required.
- All changes are pure formatting functions at read/render time and are trivially reversible without data migration.

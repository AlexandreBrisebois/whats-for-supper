# Tasks

## 1. Backend Unit-Aware Formatting in Ingredient, Package & Step Projections

**Outcome and scenarios:** Metric units (`mg`, `g`, `kg`, `ml`, `cl`, `dl`, `l`/`L`, EN/FR variants) format as decimals up to 2 decimal places without trailing zeros; imperial/count/unitless recipe quantities format as reduced whole/mixed fractions; ranges format both endpoints; package capacities format by their capacity unit; unscaled `amountText` is preserved verbatim; exact `QuantityMath` / `GroceryObservation` values remain unchanged. Covers `supper-servings/spec.md` (`Format ingredient quantities according to measurement unit` and all 5 scenarios) and `cooking/spec.md` (`Format projected cooking step quantities according to unit` and all 3 scenarios).
**Owners and boundaries:** `api/src/RecipeApi/Services/GroceryUnit.cs`, `api/src/RecipeApi/Services/StructuredRecipeContentStore.cs`, `api/src/RecipeApi/Services/SupperIngredientProjection.cs`, `api/src/RecipeApi/Services/CookingStepProjection.cs`, `api/src/RecipeApi/Services/DeclaredPackagePresentation.cs`. No OpenAPI or DB schema changes.
**Dependencies and prerequisites:** Approved `proposal.md`, `specs/supper-servings/spec.md`, `specs/cooking/spec.md`, `design.md`.
**Acceptance boundary:** In-process .NET unit/service tests (`task test:api`) exercising `SupperIngredientProjection.Read`, `CookingStepProjection.Read`, `StructuredRecipeContentStore.Render`, and `DeclaredPackagePresentation.Append`.

- [x] 1.1 Red: Add failing unit tests in `api/src/RecipeApi.Tests/Services/CanonicalRecipeReadTests.ExactDisplay.cs` and cooking step projection tests for scaled metric scalars (`125 ml` -> `187.5 ml`, `500/3 g` -> `166.67 g`), metric ranges (`10–20 ml` -> `16.67–33.33 ml`), metric package capacities (`3/2 L` -> `1.5 L`), imperial mixed fractions (`1 1/2 cup`, `3/4 tbsp`), and unscaled `amountText` preservation; run `task test:api -- --filter "FullyQualifiedName~ExactPublicDisplay|FullyQualifiedName~CookingStep"` and observe failure for metric decimal formatting.
- [x] 1.2 Green: Implement `GroceryUnit.UsesDecimalDisplay(string? raw)` in `api/src/RecipeApi/Services/GroceryUnit.cs`, `DecimalScalar` and unit-aware `Format(GroceryQuantity?, string? unitText = null)` in `api/src/RecipeApi/Services/StructuredRecipeContentStore.cs`, and pass the unit text in `SupperIngredientProjection.cs`, `DeclaredPackagePresentation.cs`, and `CookingStepProjection.cs`; re-run `task test:api -- --filter "FullyQualifiedName~ExactPublicDisplay|FullyQualifiedName~CookingStep"` and verify all cases pass.
- [x] 1.3 Run full backend suite `task test:api` to verify no regressions in `RecipeMapper`, `RecipeShareBundleService`, `GroceryRecomputeService`, or PostgreSQL integration tests.

## 2. Frontend Shared Unit Formatter, Recipe Presentation & Editor Fallback

**Outcome and scenarios:** Frontend ingredient projection display (`ingredientProjectionText`) and inline editor fallback (`ingredientDraft` when `amountText` is null) format metric units as decimals up to 2 decimal places without trailing zeros and imperial/count units as reduced whole/mixed fractions, across Recipe Detail, Tonight/Home (`TonightMenuCard`), and Cook's Mode (`useCooksModeProjection`). Covers `supper-servings/spec.md` consumer display scenarios.
**Owners and boundaries:** `pwa/src/lib/ingredient-unit-format.ts` (new), `pwa/src/lib/ingredient-presentation.ts`, `pwa/src/lib/recipes/ingredient-draft.ts`.
**Dependencies and prerequisites:** Task 1.2 unit classification and 2-decimal rounding parity.
**Acceptance boundary:** Vitest unit tests (`task test:unit`) covering `ingredientProjectionText` (both `displayText` normalization and `quantity` fallback) and `ingredientDraft`.

- [x] 2.1 Red: Add failing tests in `pwa/src/lib/ingredient-presentation.test.ts` and `pwa/src/lib/recipes/ingredient-draft.test.ts` for metric decimal formatting (`62.5 ml`, `166.67 g`, `16.67–33.33 ml`), imperial fraction preservation (`1 1/2 cups`), and `ingredientDraft` unit-aware fallback when `amountText` is null; run `task test:unit -- src/lib/ingredient-presentation.test.ts src/lib/recipes/ingredient-draft.test.ts` and observe failure.
- [x] 2.2 Green: Create `pwa/src/lib/ingredient-unit-format.ts` (`isMetricUnit`, `isImperialCulinaryUnit`, `formatDecimalRational`, `formatMixedRational`, `formatQuantityForUnit`) using `BigInt` arithmetic, and update `pwa/src/lib/ingredient-presentation.ts` and `pwa/src/lib/recipes/ingredient-draft.ts`; re-run `task test:unit -- src/lib/ingredient-presentation.test.ts src/lib/recipes/ingredient-draft.test.ts` and verify green.

## 3. Grocery List Unit-Aware Quantity Hints

**Outcome and scenarios:** Grocery List (`formatQuantityHint`) formats imperial culinary units (`cup`, `tbsp`, `tsp`, `tasse`, `c. à soupe`, `c. à thé`, `oz`, `fl oz`, `lb`, `pt`, `qt`, `gal`) as reduced whole or mixed fractions (`(1/2 cup)`, `(1 1/3 cup)`), metric units (`mg`, `g`, `kg`, `ml`, `cl`, `dl`, `l`) as decimals up to 2 decimal places without trailing zeros (`(1.23 kg)`, `(166.67 g)`), and unitless rows as decimals up to 2 decimal places (`(0.5)`, `(2–3)`, `(0)`). Covers `grocery-shopping/spec.md` (`Show trusted grocery amounts without inventing units` and all 6 scenarios).
**Owners and boundaries:** `pwa/src/components/planner/grocery-list/helpers.ts` (`formatQuantityHint`) and `pwa/src/components/planner/grocery-list/GroceryRecipeRow.tsx`.
**Dependencies and prerequisites:** Task 2.2 (`pwa/src/lib/ingredient-unit-format.ts`).
**Acceptance boundary:** Vitest unit tests for `formatQuantityHint` and affected grocery list component tests (`task test:unit`).

- [x] 3.1 Red: Add failing unit tests for `formatQuantityHint` covering imperial fractions (`1/2 cup`, `4/3 cup`, `3/2 tbsp`), metric 2-decimal rounding (`1.23456 kg` -> `(1.23 kg)`, `500/3 g` -> `(166.67 g)`), and unitless preservation (`(0)`, `(0.5)`, `(2–3)`); run `task test:unit -- src/components/planner/grocery-list/` and observe failure.
- [x] 3.2 Green: Update `formatQuantityHint` in `pwa/src/components/planner/grocery-list/helpers.ts` to use `pwa/src/lib/ingredient-unit-format.ts` (`BigInt` rational formatting for imperial fractions and metric/unitless 2-decimal rounding); re-run `task test:unit -- src/components/planner/grocery-list/` and verify green.

## 4. E2E Mock Parity

**Outcome and scenarios:** Mocked API projections in `pwa/e2e/cooking-step-projection.ts` match backend unit-aware formatting for `structuredIngredientLines`, `structuredIngredientText`, `declaredPackageSuffix`, and `cookingProjection`. Covers `supper-servings/spec.md` and `cooking/spec.md` at the Playwright mock boundary.
**Owners and boundaries:** `pwa/e2e/cooking-step-projection.ts` and `pwa/src/testing/structured-exact-display-mock.test.ts`.
**Dependencies and prerequisites:** Tasks 1.2 and 2.2.
**Acceptance boundary:** `task test:unit -- src/testing/structured-exact-display-mock.test.ts` and affected Playwright E2E specs.

- [x] 4.1 Red: Add metric decimal vs. imperial fraction cases (including ranges, package capacities, and cooking step bindings) to `pwa/src/testing/structured-exact-display-mock.test.ts`; run `task test:unit -- src/testing/structured-exact-display-mock.test.ts` and observe failure.
- [x] 4.2 Green: Update `pwa/e2e/cooking-step-projection.ts` to format metric units as up to 2 decimals and imperial/count units as mixed fractions; re-run `task test:unit -- src/testing/structured-exact-display-mock.test.ts` and verify green.

## 5. Final Integration and Verification

- [x] 5.1 Reconcile scenario acceptance across all 4 slices, inspect `git status --short` and the complete task-owned diff, run `task verify:plan -- <paths>` and `task prepare -- <paths>`, then run `task verify -- <complete-task-paths>` and record the resulting `record_path` and check statuses.

## Verification Evidence

### TDD Red / Green Evidence

- **Task 1 (Backend unit-aware formatting)**:
  - **Red**: `task test:api -- --filter "FullyQualifiedName~ExactPublicDisplay|FullyQualifiedName~CookingStep"` → exited 201 (`Failed: 14, Passed: 394, Skipped: 11, Total: 419`; metric units rendered as mixed/raw fractions instead of decimals).
  - **Green**: `task test:api -- --filter "FullyQualifiedName~ExactPublicDisplay|FullyQualifiedName~CookingStep"` → exited 0 (`Failed: 0, Passed: 408, Skipped: 11, Total: 419`).
  - **Full backend suite (1.3)**: `task test:api` → exited 0 (`Failed: 0, Passed: 2476, Skipped: 475, Total: 2951`; skipped tests are Postgres integration suites requiring `WFS_TEST_POSTGRES_CONNECTION`).
- **Task 2 (Frontend shared unit formatter, presentation & editor fallback)**:
  - **Red**: `task test:unit -- src/lib/ingredient-presentation.test.ts src/lib/recipes/ingredient-draft.test.ts` → exited 201 (`2 failed | 19 passed (21)`).
  - **Green**: `task test:unit -- src/lib/ingredient-presentation.test.ts src/lib/recipes/ingredient-draft.test.ts` → exited 0 (`21 passed (21)`).
  - **Post-verify fix & re-run** (preserving locale grouping in `TonightMenuCard` fallback and lossless `rawQuantityText` for `ingredientPackageDraft`): `task test:unit -- src/lib/ingredient-presentation.test.ts src/lib/recipes/ingredient-draft.test.ts src/components/home/TonightMenuCard.test.tsx src/lib/api/recipes.test.ts` → exited 0 (`79 passed (79)`).
- **Task 3 (Grocery List unit-aware quantity hints)**:
  - **Red**: `task test:unit -- src/components/planner/grocery-list/ src/components/planner/GroceryList.test.tsx` → exited 201 (`13 failed | 127 passed (140)`).
  - **Green**: `task test:unit -- src/components/planner/grocery-list/ src/components/planner/GroceryList.test.tsx` → exited 0 (`140 passed (140)`).
- **Task 4 (E2E mock parity)**:
  - **Red**: `task test:unit -- src/testing/structured-exact-display-mock.test.ts` → exited 201 (`1 failed | 5 passed (6)`).
  - **Green**: `task test:unit -- src/testing/structured-exact-display-mock.test.ts` → exited 0 (`6 passed (6)`).

### Preparation, Scope Review & Final Verification

- **Scope Review**: Inspected `git status --short` and `git diff`; `QuantityMath`, `GroceryObservation`, `ExactQuantity`, persisted `amount`/`amountText`, `specs/openapi.yaml`, generated Kiota clients, and database migrations are all untouched.
- **`task prepare`**: Ran `task prepare -- <16 application paths>` → exited 0 (`format:pwa: passed`, `format:api: passed`).
- **`task verify`**: Ran `task verify -- <17 complete task paths>` → exited 0 (`automated_checks_passed: true`, `record_path: .task/agent-finish/runs/784745d78a3845118d4acf6467bd0401.json`, `tested_identity: 11b9e4326f4786d38f01677a92134eca34ce4203ce601025ec7c5bef126d465f`):
  - `documentation`: `passed`
  - `spec:check`: `passed` (`44 passed, 0 failed`)
  - `lint`: `passed`
  - `format:check:pwa`: `passed`
  - `typecheck`: `passed`
  - `test:unit`: `passed`
  - `agent:test:impact`: `passed`
  - `test:api`: `passed`
  - `review:contracts`: `passed` (static checks only; no live API/database claim)
  - `test:agent`: `not-applicable`
  - `database-behavior`: `not-applicable`

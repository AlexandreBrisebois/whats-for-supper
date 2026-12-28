# Proposal

## Why

**Household priority tier:** `P2 Nice-to-Have`

Following `rationalize-backfill-workflows`, vegetarian classification is already performed inside the single-shot `RecipeCategorizer` call alongside `cuisineType`, `mealTypes`, `primaryMealType`, and `focuses`. No active workflow or endpoint calls `classify-recipe-vegetarian`, `ClassifyRecipeVegetarianProcessor`, or `VegetarianClassificationStatusProcessor` anymore, leaving dead workflow/processor code and an unguarded edge case where `RecipeCategorizer` passes empty ingredients (`[]`) to the LLM and relies only on prompt instructions not to classify `isVegetarian` from the title alone.

**North Star household payoff:** Households get deterministic, ingredient-grounded vegetarian classification from a single AI call with zero redundant workflows or unused processors to maintain.

## Outcome and Scope

### Observable Outcome
- `RecipeCategorizer` deterministically sets `isVegetarian = null` in C# whenever `RecipeMapper.GetUnscaledIngredientLines(recipe)` is empty, matching the safety guarantee previously enforced by `ClassifyRecipeVegetarianProcessor` without adding a multi-turn chat or second LLM call.
- `classify-recipe-vegetarian.yaml`, `ClassifyRecipeVegetarianProcessor`, `VegetarianClassificationStatusProcessor`, their DI registrations, their processor unit tests, and the `B5` trigger in `api/src/RestClient/07-workflow.rest` are retired.
- Historical workflow receipt validation for persisted `"ClassifyRecipeVegetarian"` task rows remains intact inside `WorkflowProcessorHistoryFormatter` so existing workflow history records remain readable and verifiable.
- `docs/generated/route-map.md`, `EconomyCorpusRebuildTests.cs`, and `WorkflowDefinitionValidationTests.cs` reflect the retired workflow and processors.

### Explicit Deferrals
- **Removing `VegetarianClassificationPolicy` or `VegetarianClassificationOptions`:** Deferred; both are actively used by `RecipeCategorizer` for prompt rules.
- **Changing `CategorizeRecipeProcessor` or `POST /api/management/recipes/enrich` to a multi-turn chat:** Explicitly rejected; single-shot structured JSON with deterministic C# post-validation is cheaper, lower latency, and more reliable for stateless fact extraction.

## What Changes

- **Deterministic empty-ingredient guard in `RecipeCategorizer`:**
  - When a recipe has zero unscaled ingredient lines, `RecipeCategorizer.CategorizeAsync` returns `IsVegetarian = null` even if the LLM returns `true` or `false`, while still returning `CuisineType`, `MealTypes`, and `Focuses` (with `NormalizeFocuses` receiving `null` for `isVegetarian`).
- **BREAKING — Retire standalone `classify-recipe-vegetarian` workflow and vegetarian status processor:**
  - Delete `api/src/RecipeApi/Workflows/classify-recipe-vegetarian.yaml`.
  - Delete `api/src/RecipeApi/Services/Processors/ClassifyRecipeVegetarianProcessor.cs` and `api/src/RecipeApi.Tests/Services/Processors/ClassifyRecipeVegetarianProcessorTests.cs`.
  - Delete `api/src/RecipeApi/Services/Processors/VegetarianClassificationStatusProcessor.cs` and `api/src/RecipeApi.Tests/Services/Processors/VegetarianClassificationStatusProcessorTests.cs`.
  - Remove both DI registrations from `api/src/RecipeApi/Infrastructure/DependencyInjection/WorkflowServiceCollectionExtensions.cs`.
  - Inline historical `"ClassifyRecipeVegetarian"` receipt validation directly inside `api/src/RecipeApi/Services/Workflow/WorkflowProcessorHistoryFormatter.cs` so persisted historical workflow tasks stay valid.
  - Drop `B5` from `api/src/RestClient/07-workflow.rest`, remove `"ClassifyRecipeVegetarian"` from `EconomyCorpusRebuildTests.cs`, lower the minimum workflow YAML count in `WorkflowDefinitionValidationTests.cs` from `17` to `16`, and regenerate `docs/generated/route-map.md`.

## Capabilities

### New Capabilities

- None.

### Modified Capabilities

- `background-processing`: Update `Execute per-recipe rebuild pipeline with explicit rebuild mode` to drop `ClassifyRecipeVegetarian`, and add a requirement retiring the standalone `classify-recipe-vegetarian` workflow while preserving historical receipt validation for persisted `"ClassifyRecipeVegetarian"` task rows.
- `recipe-capture`: Add a requirement ensuring `isVegetarian` is classified exclusively during unified single-shot recipe categorization with a deterministic empty-ingredient guard returning `null`.

## Impact

- **Categorization & workflow history:** `api/src/RecipeApi/Services/Categorization/RecipeCategorizer.cs`, `api/src/RecipeApi/Services/Workflow/WorkflowProcessorHistoryFormatter.cs`.
- **DI & retired files:** `api/src/RecipeApi/Infrastructure/DependencyInjection/WorkflowServiceCollectionExtensions.cs`, `api/src/RecipeApi/Workflows/classify-recipe-vegetarian.yaml` (removed), `api/src/RecipeApi/Services/Processors/ClassifyRecipeVegetarianProcessor.cs` (removed), `api/src/RecipeApi/Services/Processors/VegetarianClassificationStatusProcessor.cs` (removed).
- **Tests:** `api/src/RecipeApi.Tests/Services/Processors/ClassifyRecipeVegetarianProcessorTests.cs` (removed), `api/src/RecipeApi.Tests/Services/Processors/VegetarianClassificationStatusProcessorTests.cs` (removed), `api/src/RecipeApi.Tests/Services/Management/EconomyCorpusRebuildTests.cs`, `api/src/RecipeApi.Tests/Contracts/WorkflowDefinitionValidationTests.cs`, plus new unit tests for `RecipeCategorizer` empty-ingredient guard and historical `"ClassifyRecipeVegetarian"` receipt validation.
- **RestClient & generated docs:** `api/src/RestClient/07-workflow.rest`, `docs/generated/route-map.md`.

# Design

## Context and Existing Ownership

Refer to `openspec/changes/retire-standalone-vegetarian-classifier/proposal.md` for motivation and scope.

### Observed Seams
- `api/src/RecipeApi/Services/Categorization/RecipeCategorizer.cs`: single-shot structured JSON call returning `cuisineType`, `mealTypes`, `primaryMealType`, `isVegetarian` (using `VegetarianClassificationPolicy.BuildPromptRules()`), and `focuses`. Currently passes `RecipeMapper.GetUnscaledIngredientLines(recipe)` into the prompt without an explicit C# guard when the list is empty.
- `api/src/RecipeApi/Services/Processors/ClassifyRecipeVegetarianProcessor.cs` and `api/src/RecipeApi/Workflows/classify-recipe-vegetarian.yaml`: no active workflow or endpoint triggers them after `rationalize-backfill-workflows`. The only remaining code references are:
  - `api/src/RecipeApi/Infrastructure/DependencyInjection/WorkflowServiceCollectionExtensions.cs` (DI registration),
  - `api/src/RecipeApi/Services/Workflow/WorkflowProcessorHistoryFormatter.cs` line 273 (`ValidateOriginalHistory` for historical persisted `"ClassifyRecipeVegetarian"` rows),
  - `api/src/RecipeApi.Tests/Services/Management/EconomyCorpusRebuildTests.cs` line 76 (stub processor list),
  - `api/src/RestClient/07-workflow.rest` (`B5`).
- `api/src/RecipeApi/Services/Processors/VegetarianClassificationStatusProcessor.cs`: registered in DI alongside `ClassifyRecipeVegetarianProcessor` with no workflow YAML or HTTP route referencing it.

## Decisions and Tradeoffs

### Decision 1: Keep vegetarian classification merged inside single-shot `RecipeCategorizer` with a deterministic C# guard
- **Option A (Selected):** Keep `isVegetarian` in the single-shot JSON response of `RecipeCategorizer.CategorizeAsync`, and capture `var ingredients = RecipeMapper.GetUnscaledIngredientLines(recipe);` before building the prompt. When `ingredients.Count == 0`, set `isVegetarian = null` deterministically after JSON deserialization (before `RecipeFocusClassifier.NormalizeFocuses(result.Focuses, isVegetarian)`).
- **Option B (Rejected):** Convert categorization to a multi-turn AI chat or keep a separate `ClassifyRecipeVegetarianProcessor` step.
  - *Cons:* Adds latency, duplicate input tokens, and extra failure/retry states without improving accuracy on a stateless fixed-schema extraction task.

**Strong Recommendation:** Option A — preserves the exact safety guarantee of the retired processor (never inferring `isVegetarian` from title/description alone) inside one call.

### Decision 2: Inline historical receipt validation into `WorkflowProcessorHistoryFormatter`
- Move the read-only `ValidateOriginalHistory` logic from `ClassifyRecipeVegetarianProcessor` into a private helper `ValidateClassifyVegetarianHistory(string? payload, string? returned)` inside `api/src/RecipeApi/Services/Workflow/WorkflowProcessorHistoryFormatter.cs`.
- Keeps persisted historical workflow instances with `ProcessorName == "ClassifyRecipeVegetarian"` verifiable without keeping an unused `IWorkflowProcessor` registered in DI.

### Decision 3: Retire `classify-recipe-vegetarian.yaml`, `ClassifyRecipeVegetarianProcessor`, and `VegetarianClassificationStatusProcessor`
- Delete both processors, the YAML workflow, and their processor-specific unit test files.
- Remove both DI registrations from `WorkflowServiceCollectionExtensions.cs`.
- Remove `B5` from `api/src/RestClient/07-workflow.rest`.
- Update `EconomyCorpusRebuildTests.cs` (remove `"ClassifyRecipeVegetarian"` from the stubbed processor array) and `WorkflowDefinitionValidationTests.cs` (update minimum YAML count from `17` to `16`).
- Refresh `docs/generated/route-map.md` via `task prepare`.

## First Observable Slice

1. **Deterministic empty-ingredient guard in `RecipeCategorizer`:** Add unit tests asserting empty ingredients force `IsVegetarian == null` (even when the stubbed LLM returns `true`), and non-empty ingredients preserve `true`/`false`.
2. **Retire standalone workflow & processors while keeping history validation:** Inline `ValidateClassifyVegetarianHistory` in `WorkflowProcessorHistoryFormatter.cs` with focused unit tests, delete the retired workflow/processor/test files, remove DI registrations, drop `B5` from `07-workflow.rest`, and update `EconomyCorpusRebuildTests.cs` and `WorkflowDefinitionValidationTests.cs`.

## Compatibility, Rollout and Reversal

- **No database migration required.** Existing `recipes.is_vegetarian` values and historical `workflow_tasks` rows remain intact.
- **Reversal:** Restoring the deleted YAML/processor files and reverting the DI/formatter edits restores the prior layout without data loss.

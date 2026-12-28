# Proposal

## Why

**Household priority tier:** `P1 Should-Have`

WFS currently exposes overlapping backfill, enrichment, and reindex endpoints and workflows (`backfill-search`, `search-reconciliation`, `recipe-categorization-backfill`, `vegetarian-classification-backfill`, `fill-unfinished`, `recipe-rebuild`, and single-recipe `reindex`/`categorize-recipe`). In practice, operators cannot tell which call populates `recipes.focuses`, duplicate Gemini calls run for vegetarian classification, single-recipe categorization leaves `recipe_search_documents.search_metadata` stale, and open `ai_batch_jobs` items are invisible in `GET /api/management/search-status`.

**North Star household payoff:** Households and operators get a predictable, low-cost three-verb model (**Enrich**, **Reindex**, **Rebuild**) with clear queue visibility and zero redundant AI calls.

## Outcome and Scope

### Observable Outcome
- Redundant vegetarian-only backfill (`vegetarian-classification-backfill.yaml` / `BackfillVegetarianClassificationProcessor`) and the duplicate `classify_vegetarian` step after `categorize_recipe` in `recipe-rebuild.yaml` are retired, folding missing `isVegetarian` into categorization.
- `GET /api/management/search-status` (`ManagementSearchStatusResponse`) exposes `recipesMissingFocuses` and open `ai_batch_jobs` item counts per `job_kind` (`embeddings`, `focusClassification`, `heroImage`).
- `CategorizeRecipeProcessor` refreshes `recipe_search_documents.search_metadata` in place when `recipes` metadata changes without changing `source_fingerprint` or invalidating `embedding_status = "ready"`.
- A dedicated `RecipeEnrichmentService` behind `POST /api/management/recipes/enrich` (accepting `{ recipeId?, scopes?: ["categorize", "focuses", "hero"], force?: false }`) owns domain enrichment for both single recipes and corpus scans. `POST /api/settings/ai-status/fill-unfinished` delegates to it.
- `recipe-categorization-backfill` is retired in favor of `POST /api/management/recipes/enrich` (`scopes: ["categorize"]`).
- `search-reconciliation` (`POST /api/management/search/reindex`, renamed from `POST /api/management/backfill-search`) is strictly scoped to `recipe_search_documents` (lexical + embeddings), while `search_metadata.focuses` continues to use `RecipeFocusClassifier.Classify`.
- All RestClient files (`api/src/RestClient/04-management.rest`, `api/src/RestClient/07-workflow.rest`, `api/src/RestClient/14-demo-reindex-and-capture.rest`) and affected docs (`docs/operations/gemini-batch-and-economy.md`, `docs/operations/hybrid-recipe-search-rollout.md`, `docs/design/visual-language/designs/settings-portions-and-reindex-journeys.md`, plus generated `docs/generated/route-map.md`) reflect the new routes and retired triggers.

### Explicit Deferrals
- **Removing `POST /api/settings/ai-status/fill-unfinished`:** Deferred; it stays as a backwards-compatible alias used by Settings UI (`AiReadingSettingsSection`) delegating directly to `RecipeEnrichmentService`.
- **Adding a UI button for `POST /api/management/recipes/enrich`:** Deferred; this change rationalizes the backend API, workflows, status observability, and operator `.rest` docs.
- **Deleting `classify-recipe-vegetarian.yaml` / `ClassifyRecipeVegetarianProcessor`:** Deferred only if an active caller remains; currently only `vegetarian-classification-backfill`, `SearchReconciliationWorkflow.QueueUnfinishedGapFillAsync`, and `recipe-rebuild.yaml` call it (plus `07-workflow.rest` B5), so retiring the backfill and removing the duplicate steps leaves the single-recipe processor untouched unless explicitly removed during apply.

## What Changes

- **Retire redundant vegetarian backfill & duplicate rebuild step:**
  - Remove `api/src/RecipeApi/Workflows/vegetarian-classification-backfill.yaml` and `api/src/RecipeApi/Services/Processors/BackfillVegetarianClassificationProcessor.cs` (and DI registration / tests).
  - Remove the `classify_vegetarian` step from `api/src/RecipeApi/Workflows/recipe-rebuild.yaml` (re-linking `recipe_ready` to depend on `categorize_recipe`).
  - Fold `r.IsVegetarian == null` into categorization inside enrichment rather than triggering a separate vegetarian workflow.
- **Expose AI batch queue and focus backlog visibility in `search-status`:**
  - Extend `ManagementSearchStatusResponse` in `specs/openapi/schemas/management.yaml` and `ManagementQueryService.GetSearchStatusAsync` with `recipesMissingFocuses` and `openBatchJobs` (`embeddings`, `focusClassification`, `heroImage`).
  - Regenerate Kiota client and update stateful mocks (`pwa/e2e/mock-api/`).
- **BREAKING — Rename `POST /api/management/backfill-search` → `POST /api/management/search/reindex`:**
  - Rename the route in `specs/openapi/paths/management.yaml`, `api/src/RecipeApi/Controllers/ManagementController.cs`, generated Kiota client, `pwa/src/lib/api/management.ts`, stateful mock `pwa/e2e/mock-api/routes/management/library.ts`, `pwa/e2e/settings-portions-and-reindex.spec.ts`, and backend tests (`ManagementControllerTests.cs`, `SearchReindexIntegrationTests.cs`).
- **Close single-recipe sidecar gap & update RestClient and docs:**
  - Update `api/src/RecipeApi/Services/Processors/CategorizeRecipeProcessor.cs` to refresh `recipe_search_documents.search_metadata` in place outside `source_fingerprint` without invalidating compatible embeddings.
  - Update `api/src/RestClient/04-management.rest`, `api/src/RestClient/07-workflow.rest` (drop duplicate raw triggers C1b, C2, C5; document `POST /api/management/recipes/enrich`, `POST /api/management/search/reindex`, `GET /api/management/search-status`, and `POST /api/recipes/{id}/reindex`), and `api/src/RestClient/14-demo-reindex-and-capture.rest`.
  - Update `docs/operations/gemini-batch-and-economy.md`, `docs/operations/hybrid-recipe-search-rollout.md`, `docs/design/visual-language/designs/settings-portions-and-reindex-journeys.md`, and regenerate `docs/generated/route-map.md`.
- **Split Domain Enrichment from Search Reindexing:**
  - Add `RecipeEnrichmentService` and `POST /api/management/recipes/enrich` (`specs/openapi/paths/management.yaml`, `specs/openapi/schemas/management.yaml`, `ManagementController.cs`).
  - Delegate `SettingsController.FillUnfinishedRecipes` (`POST /api/settings/ai-status/fill-unfinished`) to `RecipeEnrichmentService`.
  - Retire `api/src/RecipeApi/Workflows/recipe-categorization-backfill.yaml` and `api/src/RecipeApi/Services/Processors/BackfillRecipeCategorizationProcessor.cs` (and DI registration / tests).
  - Move `focus_classification` AI batch queueing out of `SearchReconciliationWorkflow` into `RecipeEnrichmentService`, keeping `search-reconciliation` strictly focused on `recipe_search_documents` (lexical + embeddings).

## Capabilities

### New Capabilities

- None.

### Modified Capabilities

- `search-indexing`: Rename `POST /api/management/backfill-search` to `POST /api/management/search/reindex`, keep `search-reconciliation` strictly focused on lexical and embedding search state while moving `focus_classification` batching and domain enrichment into `POST /api/management/recipes/enrich`, expose open `ai_batch_jobs` and `recipesMissingFocuses` in `GET /api/management/search-status`, refresh `search_metadata` in place after `CategorizeRecipeProcessor`, and retire redundant `vegetarian-classification-backfill` and `recipe-categorization-backfill` workflows.

## Impact

- **Contracts & generated client:** `specs/openapi/paths/management.yaml`, `specs/openapi/schemas/management.yaml`, `specs/openapi.yaml`, `pwa/src/lib/api/generated/`.
- **PWA & E2E:** `pwa/src/lib/api/management.ts`, `pwa/e2e/mock-api/routes/management/library.ts`, `pwa/e2e/settings-portions-and-reindex.spec.ts`.
- **Backend controllers & services:** `api/src/RecipeApi/Controllers/ManagementController.cs`, `api/src/RecipeApi/Controllers/SettingsController.cs`, `api/src/RecipeApi/Services/Management/ManagementQueryService.cs`, `api/src/RecipeApi/Services/Management/RecipeEnrichmentService.cs` (new), `api/src/RecipeApi/Services/Search/SearchReconciliationWorkflow.cs`, `api/src/RecipeApi/Services/Processors/CategorizeRecipeProcessor.cs`, `api/src/RecipeApi/Infrastructure/DependencyInjection/WorkflowServiceCollectionExtensions.cs`.
- **Workflows & retired processors:** `api/src/RecipeApi/Workflows/recipe-rebuild.yaml`, `api/src/RecipeApi/Workflows/vegetarian-classification-backfill.yaml` (removed), `api/src/RecipeApi/Workflows/recipe-categorization-backfill.yaml` (removed), `api/src/RecipeApi/Services/Processors/BackfillVegetarianClassificationProcessor.cs` (removed), `api/src/RecipeApi/Services/Processors/BackfillRecipeCategorizationProcessor.cs` (removed).
- **Backend tests:** `api/src/RecipeApi.Tests/Controllers/ManagementControllerTests.cs`, `api/src/RecipeApi.Tests/Integration/SearchReindexIntegrationTests.cs`, `api/src/RecipeApi.Tests/Integration/ManagementSearchStatusTests.cs` (new), `api/src/RecipeApi.Tests/Integration/RecipeEnrichmentTests.cs` (new), `api/src/RecipeApi.Tests/Services/Ai/FocusClassificationBatchTests.cs`, `api/src/RecipeApi.Tests/Services/Processors/EconomyBackfillTests.cs`.
- **RestClient & docs:** `api/src/RestClient/04-management.rest`, `api/src/RestClient/07-workflow.rest`, `api/src/RestClient/14-demo-reindex-and-capture.rest`, `docs/operations/gemini-batch-and-economy.md`, `docs/operations/hybrid-recipe-search-rollout.md`, `docs/design/visual-language/designs/settings-portions-and-reindex-journeys.md`, `docs/generated/route-map.md`.

# Design

## Context and Existing Ownership

Refer to `openspec/changes/rationalize-backfill-workflows/proposal.md` for motivation and scope.

### Observed Seams
- **Controllers:**
  - `api/src/RecipeApi/Controllers/ManagementController.cs`: hosts `GET /api/management/search-status`, `POST /api/management/backfill-search`, and `POST /api/management/recipes/rebuild`.
  - `api/src/RecipeApi/Controllers/SettingsController.cs`: hosts `POST /api/settings/ai-status/fill-unfinished`, calling `SearchReconciliationWorkflow.QueueUnfinishedGapFillAsync`.
  - `api/src/RecipeApi/Controllers/RecipeSearchController.cs`: hosts `POST /api/recipes/{id}/reindex`, calling `SearchReconciliationWorkflow.ReindexRecipeAsync`.
- **Services & Processors:**
  - `api/src/RecipeApi/Services/Management/ManagementQueryService.cs`: computes `ManagementSearchStatusResult` (`totalReadyRecipes`, `searchableRecipes`, `enrichedRecipes`, `activeIndexingJobs`). Already counts open `Embeddings` batch items but ignores `FocusClassification`, `HeroImage`, and `recipesMissingFocuses`.
  - `api/src/RecipeApi/Services/Search/SearchReconciliationWorkflow.cs`: mixes three responsibilities — (1) bounded `search-reconciliation` lexical/embedding sweep, (2) single-recipe `ReindexRecipeAsync`, and (3) `QueueUnfinishedGapFillAsync` domain enrichment fan-out plus `focus_classification` batch queueing.
  - `api/src/RecipeApi/Services/Processors/CategorizeRecipeProcessor.cs`: persists `cuisineType`, `mealTypes`, `isVegetarian`, and `focuses` and calls `infoSync.SyncAsync`, but does **not** update `recipe_search_documents.search_metadata`.
  - `api/src/RecipeApi/Services/Processors/BackfillVegetarianClassificationProcessor.cs` and `api/src/RecipeApi/Workflows/vegetarian-classification-backfill.yaml`: redundant with `CategorizeRecipeProcessor`.
  - `api/src/RecipeApi/Services/Processors/BackfillRecipeCategorizationProcessor.cs` and `api/src/RecipeApi/Workflows/recipe-categorization-backfill.yaml`: redundant with unified enrichment.
- **Workflows & Operator Docs:**
  - `api/src/RecipeApi/Workflows/recipe-rebuild.yaml`: runs `categorize_recipe` followed immediately by `classify_vegetarian`.
  - `api/src/RecipeApi/Workflows/dreaming.yaml`: triggers `search-reconciliation` nightly.
  - `api/src/RestClient/07-workflow.rest`: duplicates C1/C1b, B1/`reindex`, and still lists C2/C5.

## Decisions and Tradeoffs

### Target 3-Verb Architecture

```mermaid
flowchart LR
    subgraph Ops["3 Clear Operations (Corpus + Single Recipe)"]
        E["1. Enrich (AI domain facts)\nPOST /api/management/recipes/enrich\n(scopes: categorize, focuses, hero)"]
        R["2. Reindex (Search projection only)\nPOST /api/management/search/reindex\nPOST /api/recipes/{id}/reindex"]
        B["3. Rebuild (v3 content re-extraction)\nPOST /api/management/recipes/rebuild"]
    end

    subgraph Compat["Backwards-Compatible Alias"]
        S["POST /api/settings/ai-status/fill-unfinished"]
    end

    subgraph Status["Unified Observability"]
        ST["GET /api/management/search-status\n(+ recipesMissingFocuses, openBatchJobs)"]
    end

    S --> E
    E -->|"categorize / focus batch / hero batch"| DB_R["recipes + recipe.info"]
    E -->|"in-place metadata sync"| DB_S["recipe_search_documents"]
    R -->|"lexical + embeddings only"| DB_S
    B -->|"re-extract v3 -> categorize -> reindex"| DB_R
    DB_R -.-> ST
    DB_S -.-> ST
```

### Decision 1: Rename `backfill-search` → `search/reindex` and add `POST /api/management/recipes/enrich`
- **Option A (Selected):** Rename `POST /api/management/backfill-search` → `POST /api/management/search/reindex` across OpenAPI, Kiota client, `ManagementController.cs`, `pwa/src/lib/api/management.ts`, stateful mocks, tests, RestClient files, and docs; add `POST /api/management/recipes/enrich` backed by `RecipeEnrichmentService`; keep `POST /api/settings/ai-status/fill-unfinished` delegating to `RecipeEnrichmentService`.
- **Option B (Rejected):** Keep the legacy `POST /api/management/backfill-search` path alongside the new model.
  - *Cons:* Preserves confusing "backfill" terminology in API paths, RestClient files, and ops docs.

**Strong Recommendation:** Option A — aligns the HTTP routes directly with the 3-verb model (**Enrich**, **Reindex**, **Rebuild**) while keeping the Settings UI `fill-unfinished` alias intact.

### Decision 2: Additive `openBatchJobs` and `recipesMissingFocuses` on `GET /api/management/search-status`
- Keep `totalReadyRecipes`, `searchableRecipes`, `enrichedRecipes`, `activeIndexingJobs`, and `demoMode` unchanged.
- Add:
  - `recipesMissingFocuses: integer` (count of ready, undeleted recipes with `Focuses == null`).
  - `openBatchJobs: { embeddings: integer, focusClassification: integer, heroImage: integer }` (open `ai_batch_jobs` items in `AiBatchItemStatus.Open` grouped by `BatchJob.JobKind`).
- Note: `activeIndexingJobs` continues to represent active search indexing work (`index-recipe-search` + `search-reconciliation` + open `embeddings` batch items) so `SearchIndexSection` polling behavior stays unchanged.

### Decision 3: `CategorizeRecipeProcessor` updates `search_metadata` in place
- After saving `tracked` in `CategorizeRecipeProcessor.CategorizeAsync`, if a `recipe_search_documents` row exists for `recipeId`, rebuild `content = new RecipeSearchDocumentBuilder().Build(tracked)` and update `document.SearchMetadata = content.SearchMetadata` in place **without** changing `SourceFingerprint`, `IndexStatus`, or `EmbeddingStatus`.
- Reuse `SearchIndexWorkflow.LockDocumentAsync` (same pattern as `FocusClassificationBatchResultHandler.cs`).

### Decision 4: Retire `vegetarian-classification-backfill` and `recipe-categorization-backfill`
- Delete both YAML workflows, both processors, their DI registrations in `WorkflowServiceCollectionExtensions.cs`, and their processor-specific unit tests.
- Remove `classify_vegetarian` from `recipe-rebuild.yaml` (`recipe_ready` depends directly on `categorize_recipe`).
- Keep `ClassifyRecipeVegetarianProcessor` / `classify-recipe-vegetarian.yaml` untouched unless requested separately, as noted in `proposal.md`.

### Decision 5: Decouple `focus_classification` batching from `SearchReconciliationWorkflow`
- Move `QueueFocusClassificationAsync` call sites from `SearchReconciliationWorkflow.RefreshAsync` into `RecipeEnrichmentService`.
- `SearchReconciliationWorkflow` still computes `search_metadata.focuses` via `RecipeFocusClassifier.Classify(recipe)` (persisted or deterministic fallback), so keyword/Focus search stays immediately accurate while `search-reconciliation` stays strictly about `recipe_search_documents` (lexical + embeddings).

## First Observable Slice

1. **Contract + `search-status` observability:**
   - Extend `ManagementSearchStatusResponse` in `specs/openapi/schemas/management.yaml`, bundle + regenerate Kiota client, update `ManagementQueryService.GetSearchStatusAsync`, and verify `GET /api/management/search-status` returns `recipesMissingFocuses` and `openBatchJobs` against PostgreSQL.
2. **Eliminate duplicate AI work + sidecar drift:**
   - Update `CategorizeRecipeProcessor` to refresh `search_metadata` in place; remove `classify_vegetarian` from `recipe-rebuild.yaml`; retire `vegetarian-classification-backfill`.
3. **Unified enrichment + retire categorization backfill + clean `.rest` docs:**
   - Add `RecipeEnrichmentService` and `POST /api/management/recipes/enrich`; delegate `SettingsController.FillUnfinishedRecipes`; move `focus_classification` queueing out of `SearchReconciliationWorkflow`; retire `recipe-categorization-backfill`; clean up `api/src/RestClient/07-workflow.rest`.

## Compatibility, Rollout and Reversal

- **BREAKING route rename:** `POST /api/management/backfill-search` is renamed to `POST /api/management/search/reindex` across API, generated Kiota client, `pwa/src/lib/api/management.ts`, stateful mocks, E2E specs, RestClient files (`04-management.rest`, `07-workflow.rest`, `14-demo-reindex-and-capture.rest`), and docs (`docs/operations/gemini-batch-and-economy.md`, `docs/operations/hybrid-recipe-search-rollout.md`, `docs/design/visual-language/designs/settings-portions-and-reindex-journeys.md`). Deploy API and PWA together.
- **Additive / preserved contracts:** Existing `GET /api/management/search-status` fields remain unchanged; `POST /api/settings/ai-status/fill-unfinished` remains active as a delegating alias.
- **No database migration required:** All counts read existing `recipes` and `ai_batch_job_items` tables.
- **Reversal:** Restoring the deleted YAML/processor files and reverting `SearchReconciliationWorkflow` / `ManagementController` restores the prior layout without data loss.

## Operational Diagnosis

- Operators check `GET /api/management/search-status` to distinguish:
  - `recipesMissingFocuses > 0` with `openBatchJobs.focusClassification > 0` → AI batch is in flight (collecting/submitted/running).
  - `recipesMissingFocuses > 0` with `openBatchJobs.focusClassification == 0` → run `POST /api/management/recipes/enrich` with `{"scopes": ["focuses"]}`.
  - `enrichedRecipes < totalReadyRecipes` with `openBatchJobs.embeddings > 0` → embedding batch is in flight.

## Risks and Deferrable Questions

- **Risk: `search-reconciliation` no longer auto-queues `focus_classification` during nightly `dreaming`.**
  - *Mitigation:* New recipes already get `focuses` from `CategorizeRecipeProcessor` during import/synthesis, `RecipeMapper.MapToDto` and `RecipeSearchDocumentBuilder` both fall back to `RecipeFocusClassifier.Classify(recipe)`, and operators can run `POST /api/management/recipes/enrich` (`scopes: ["focuses"]`) for explicit corpus AI classification.

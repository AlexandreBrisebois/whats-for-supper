# Design

## Context and Existing Ownership

### Observed Root Cause
In `pwa/src/components/recipes/RecipeFiltersSheet.tsx`, the `vegetarian` Focus chip maps to `filters.vegetarianOnly = true` (evaluated as `r.is_vegetarian IS TRUE` in `api/src/RecipeApi/Services/Search/RecipeSearchPredicate.cs`), whereas the other five built-in Focus chips (`beef`, `poultry`, `pork`, `fish`, `pasta` — localized in French as `Bœuf`, `Volaille`, `Porc`, `Poisson`, `Pâtes`) send canonical English strings in `preferences.concepts`.

In `api/src/RecipeApi/Services/Search/RecipeSearchService.cs`, `RecipeSearchRanking.CreateSemanticQuery(query, concepts)` concatenates `query` and `concepts`. When AI is inactive (unconfigured, paused, Demo Mode, or semantic timeout/error), `api/src/RecipeApi/Services/Search/RecipeSearchRetrievalService.cs` falls back to `RecipeLexicalSearchRepository.SearchAsync`, which matches `d.document_text ILIKE '%fish%' OR d.document_text ~* 'fish'`. Consequently:
- Poultry recipes containing `fish sauce` match `ILIKE '%fish%'` and show up under **Fish**.
- French recipes (*Saumon au four*, *Cabillaud citronné*, *Pâtes au poisson*) and English species-named recipes (*Baked Salmon*, *Tuna Melt*) do not contain `"fish"` and are omitted.

### Reusable Ownership Seams
- **AI classification:** `api/src/RecipeApi/Services/Categorization/RecipeCategorizer.cs` already calls Gemini once per recipe to classify `cuisineType`, `mealTypes`, and `isVegetarian`, persisting to `recipes` and `recipe.info` via `RecipeInfoSyncService`.
- **AI batching:** `api/src/RecipeApi/Services/Ai/Batch/AiBatchCoordinatorService.cs`, `AiBatchSubmitter.cs`, `AiBatchProcessor.cs`, and `AiBatchResultIngestor.cs` already support text-only Gemini Batch API jobs (`CreateContentJobAsync` when `OriginalImageIndex` is null) and dispatch results by `JobKind` to registered `IAiBatchResultHandler` implementations.
- **Document construction & portability:** `api/src/RecipeApi/Services/Search/RecipeSearchDocumentBuilder.cs` (`CurrentSchemaVersion = 5`) is the single builder invoked by `SearchIndexWorkflow`, `SearchReconciliationWorkflow`, `PortableRecipeEnvelopeBuilder.BuildSearchSidecarDto`, `PortableRecipeEnvelopeReader.HydrateSearchDocument`, `ManagementSearchService`, `ZeroAiUrlRecipeExtractor`, `PdfCaptureService`, and `RecoveryDemoBaselineCoordinator`.
- **Fingerprinting:** `api/src/RecipeApi/Services/Search/SearchFingerprintService.cs` computes `source_fingerprint` from `RecipeSearchContent`.
- **Lexical & hard-filter SQL:** `api/src/RecipeApi/Services/Search/RecipeSearchPredicate.cs` already queries JSONB fields on `recipe_search_documents.search_metadata` (e.g., `totalTimeMinutes`).

## Decisions and Tradeoffs

### Decision 1: Hybrid AI-Classified + AI Batch + Deterministic Fallback vs. Deterministic-Only
- **Option A (Selected — Hybrid):**
  1. Persist nullable `recipes.focuses text[]` (and `RecipeInfo.Focuses` in `recipe.info`).
     - `null` = not yet AI-classified.
     - `[]` = AI-classified as having none of the five built-in focuses (e.g., a soup, salad, or dessert).
     - `["fish"]`, `["fish", "pasta"]`, etc. = AI-classified canonical built-in focuses (`beef`, `poultry`, `pork`, `fish`, `pasta`).
  2. On AI-enabled instances:
     - `RecipeCategorizer` returns `focuses` in its existing single Gemini classification prompt (no extra LLM round-trip for new captures).
     - Existing recipes with `recipe.Focuses == null` are backfilled via the AI batch layer (`AiBatchJobKind.FocusClassification = "focus_classification"`, `AiBatchCoalescingProfile.Bulk`, 60s coalescing) during `SearchReconciliationWorkflow`.
  3. On non-AI instances (or before an AI batch completes, or when importing an older export without `focuses`):
     - `RecipeSearchDocumentBuilder` uses persisted `recipe.Focuses` when non-null, and falls back to `RecipeFocusClassifier.Classify(recipe)` (deterministic bilingual EN/FR classifier with condiment/stock exclusions and `isVegetarian` guard).
  - *Pros:* AI-grade accuracy on nuanced EN/FR dishes (*Bouillabaisse*, *Coq au Vin*, *Carbonara*, *Tourtière*, *Pad Thai with fish sauce*), uses existing Gemini Batch API for cheap bulk backfill, exports cleanly in `recipe.info` + `search.index.json`, and still works immediately with zero AI calls on non-AI apps.
  - *Cons:* Requires a small additive SQL migration (`recipes.focuses text[]` and `ai_batch_jobs_job_kind_check`).
- **Option B (Rejected — Deterministic-Only):**
  - *Cons:* Cannot reliably classify dishes whose names/ingredients don't explicitly match a keyword dictionary.

**Strong Recommendation:** Option A — matches the proven WFS pattern already used for `cuisineType`, `mealTypes`, and `isVegetarian`.

### Decision 2: Exclude `focuses` from `source_fingerprint`
- Split `RecipeSearchContent` into `SearchMetadata` (full persisted JSONB including `"focuses"`) and `FingerprintMetadata` (existing non-focus keys only), keeping `CurrentSchemaVersion = 5` and hashing `FingerprintMetadata` in `SearchFingerprintService`.
- *Why:* `DocumentText` sent to Gemini Embeddings is unchanged, so 100% of existing vector embeddings remain valid when `focuses` is backfilled by AI batch, tuned in the fallback dictionary, or reimported.
- *Guardrail:* `SearchReconciliationWorkflow.RefreshAsync` checks `&& string.Equals(sidecar.SearchMetadata, content.SearchMetadata, StringComparison.Ordinal)` in `isSearchable` so reconciliation updates `search_metadata` in place while preserving `embedding_status = "ready"` when `HasReadyVector(sidecar, fingerprint)` is true.

### Decision 3: AI Batch Focus Classification (`AiBatchJobKind.FocusClassification`)
- Add `AiBatchJobKind.FocusClassification = "focus_classification"` in `api/src/RecipeApi/Models/AiBatchJob.cs` and extend `ai_batch_jobs_job_kind_check` in `api/database/schema.sql` and `api/database/compatibility.d/`.
- Prompt format: compact JSON-only prompt built from recipe name, description, ingredients, and `isVegetarian`, asking Gemini to select zero or more canonical IDs from `["beef", "poultry", "pork", "fish", "pasta"]` based on the main dish protein/base (explicitly ignoring condiments/stocks like `fish sauce` / `sauce de poisson` or broths, and returning no meat/fish when `isVegetarian` is true).
- `FocusClassificationBatchResultHandler : IAiBatchResultHandler` handles `AiBatchJobKind.FocusClassification`:
  - Parses and normalizes returned focus IDs (filtering strictly to the 5 built-in canonical IDs, enforcing `isVegetarian` guard, deduplicating and sorting ordinally).
  - Persists `recipe.Focuses` to PostgreSQL, syncs `recipe.info` via `RecipeInfoSyncService`, and refreshes `recipe_search_documents.search_metadata` via `RecipeSearchDocumentBuilder` (without changing `source_fingerprint` or `embedding_status`).
- `SearchReconciliationWorkflow.RefreshAsync`:
  - Immediately persists `search_metadata.focuses` (using `recipe.Focuses` if non-null, else deterministic fallback) so non-AI search works immediately.
  - When `!demoMode.Enabled && aiCapability.IsActive && (recipe.Focuses is null || force)` and no open `focus_classification` batch item exists for `recipeId`, enqueues an `AiBatchJobKind.FocusClassification` item into `AiBatchCoordinatorService` (`AiBatchCoalescingProfile.Bulk`, using Gemini text model from `GeminiOptions`).

### Decision 4: Deterministic Bilingual Fallback Rules (`RecipeFocusClassifier`)
- Used whenever `recipe.Focuses is null` (recipes created on non-AI apps, older exports without `focuses`, or before AI batch completion).
- Accent-folded, word-boundary matching across EN and FR for `beef`, `poultry`, `pork`, `fish`, `pasta`.
- Strips condiment/stock false-positive phrases before matching ingredients/description (`fish sauce`, `sauce de poisson`, `sauce poisson`, `nuoc mam`, `oyster sauce`, `sauce aux huitres`, `worcestershire`, `anchovy paste`, `pate d'anchois`, `chicken broth/stock`, `bouillon de poulet`, `beef broth/stock`, `bouillon de boeuf`, etc.).
- Enforces `isVegetarian == true` guard (never emits `beef`, `poultry`, `pork`, or `fish`; still allows `pasta`).

### Decision 5: Non-AI Focus Retrieval & Multi-Select Semantics
- In `RecipeSearchService` / `RecipeSearchRetrievalService`:
  - Partition normalized `preferences.concepts` into `builtInFocuses` (`beef`, `poultry`, `pork`, `fish`, `pasta`) and `customConcepts`.
  - When **AI semantic search is active**, keep existing `semanticQuery` + `VectorSearchAsync` behavior unchanged.
  - When **non-AI / lexical fallback** executes:
    - Filter built-in focuses using PostgreSQL `jsonb_exists_any(d.search_metadata -> 'focuses', @focuses)` (**OR** semantics across multiple selected Focus chips, matching Cuisines and Meal Types, and avoiding Npgsql `?|` parameter parsing issues).
    - Focus-only non-AI queries return matching ready search documents ordered via `RecipeSearchRanking.OrderStrictCandidates` without running `word_similarity` against `"fish"`.
    - Focus + typed text queries apply the structured `focuses` filter and run lexical text matching only on the typed text / custom concepts.

## First Observable Slice

1. **Deterministic fallback + fingerprint preservation + non-AI PostgreSQL search:**
   - Index EN poultry with `fish sauce`, EN *Baked Lemon Salmon*, and FR *Saumon au four* / *Pâtes au poisson*.
   - Verify `search_metadata.focuses` prefers persisted `recipe.Focuses` when set and falls back deterministically when `null`, `source_fingerprint` is unchanged, and non-AI `RecipeSearchService.SearchAsync` with `concepts: ["fish"]` returns only fish recipes (EN + FR) and excludes the poultry recipe.
2. **AI classification + AI batch handler + reconciliation:**
   - Verify `RecipeCategorizer` populates `recipe.Focuses`, `SearchReconciliationWorkflow` enqueues `AiBatchJobKind.FocusClassification` when AI is active and `recipe.Focuses is null`, and `FocusClassificationBatchResultHandler` writes `recipe.Focuses`, updates `recipe.info`, and refreshes `search_metadata.focuses` while keeping `embedding_status = "ready"`.
3. **Export -> Reimport round-trip:**
   - Export AI-classified recipes via `RecipeLibraryExportService` (verifying `recipe.info` carries `focuses` and `search.index.json` carries `searchMetadata.focuses` with `embeddingStatus: "ready"`), then import via `RecipeLibraryImportService` (both clean import and `conflictPolicy: "overwrite"`, including an older export lacking `focuses`) with zero AI calls and verify non-AI Focus search returns accurate results immediately.

## Persistence and Side Effects

- **Authoritative source of truth:** `recipes.focuses` (nullable `text[]`) is the authoritative persisted classification (mirrored into `recipe.info` for portability); `recipe_search_documents.search_metadata -> 'focuses'` is the indexed read projection (preferring `recipes.focuses` when non-null, falling back to `RecipeFocusClassifier` when null).
- **Idempotency:** `SearchReconciliationWorkflow` deduplicates open `focus_classification` batch items per `recipeId` (same pattern as `HasOpenBatchItemAsync` for embeddings).

## Compatibility, Rollout and Reversal

- **Database migration:** Additive nullable column `ALTER TABLE recipes ADD COLUMN IF NOT EXISTS focuses text[];` and updating `ai_batch_jobs_job_kind_check` in both `api/database/schema.sql` and an idempotent script in `api/database/compatibility.d/`.
- **Backwards compatibility:** `SchemaVersion` remains `5` and `source_fingerprint` is unchanged. Older `recipe.info` and `search.index.json` files without `focuses` import cleanly (hydrating `recipe.Focuses = null` and populating `search_metadata.focuses` via deterministic fallback with zero AI calls).
- **Rollout:** On an AI-enabled instance, trigger `POST /api/management/backfill-search` to batch-classify `focuses` via Gemini Batch API, then export and reimport into any non-AI instance (which gets the AI-classified `focuses` with zero AI calls). On a standalone non-AI instance, export+reimport (`overwrite`) or `POST /api/management/backfill-search` populates deterministic `focuses` immediately.
- **Reversal:** Reverting code leaves the nullable `recipes.focuses` column unused and harmless; PostgreSQL JSONB ignores unused keys in `search_metadata`.

## Risks and Deferrable Questions

- **Risk: LLM returns unexpected focus strings (e.g., `"seafood"`, `"chicken"`, `"vegetarian"`).**
  - *Mitigation:* Strictly normalize/whitelist LLM output in both `RecipeCategorizer` and `FocusClassificationBatchResultHandler` (mapping only canonical built-in IDs `beef`, `poultry`, `pork`, `fish`, `pasta`, and enforcing `isVegetarian == true` exclusion of meat/fish).
- **Risk: `Npgsql` JSONB `?|` operator parameter conflict.**
  - *Mitigation:* Use `jsonb_exists_any(d.search_metadata -> 'focuses', @focuses)` with `NpgsqlDbType.Array | NpgsqlDbType.Text`.

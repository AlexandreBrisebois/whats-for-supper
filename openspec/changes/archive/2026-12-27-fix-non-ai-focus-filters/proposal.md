# Proposal

## Why

**Household priority tier:** `P1 Should-Have`

When What's for Supper runs without AI (AI unconfigured, paused, Demo Mode, or semantic fallback), the **Focus** filter chips on `/recipes` (`Beef`, `Poultry`, `Pork`, `Fish`, `Pasta` — and their French labels `Bœuf`, `Volaille`, `Porc`, `Poisson`, `Pâtes`) do not filter accurately. Today, selecting **Fish** (`preferences.concepts: ["fish"]`) falls back in `api/src/RecipeApi/Services/Search/RecipeSearchRetrievalService.cs` to raw lexical substring matching (`d.document_text ILIKE '%fish%'`) in `api/src/RecipeApi/Services/Search/RecipeLexicalSearchRepository.cs`. This causes two reproducible defects:

1. **False positives:** Poultry dishes that use a condiment like `fish sauce` match `ILIKE '%fish%'` and appear under **Fish**.
2. **False negatives:** English recipes named after species (e.g., *Baked Salmon*, *Lemon Cod*) and French recipes (e.g., *Saumon au four*, *Pâtes au poisson*, *Poulet rôti*) never contain the literal English concept string (`"fish"`, `"poultry"`, etc.) and are missed completely.

Furthermore, pure keyword matching struggles on nuanced dishes (e.g., *Bouillabaisse*, *Coq au Vin*, *Carbonara*, *Tourtière*) where AI already classifies `cuisineType`, `mealTypes`, and `isVegetarian` accurately and exports them for zero-AI households.

**North Star household payoff:** Households running without AI can pick *Fish* or *Poisson* (or any Focus filter) and immediately trust that their own recipes appear accurately — carrying the sorting work without surprises or dead ends.

## Outcome and Scope

### Reproducible Defect
- In non-AI mode, selecting Focus = `Fish` (`Poisson`) returns poultry recipes containing `fish sauce` and omits salmon/cod/poisson recipes that do not contain the literal substring `"fish"`.
- The same defect affects all five concept-based Focus filters (`beef`, `poultry`, `pork`, `fish`, `pasta`) in both English and French (`vegetarian` already uses the structured `recipes.is_vegetarian` column).

### Intended Correction (Hybrid AI-Classified + AI Batch + Deterministic Fallback)
- **Persisted AI-classified Focus facts (`recipes.focuses` + `recipe.info`):** Store nullable `focuses text[]` on `recipes` (and `focuses` in `recipe.info`) for canonical built-in focus tags (`beef`, `poultry`, `pork`, `fish`, `pasta`).
  - When AI is active, extend `RecipeCategorizer` to classify `focuses` alongside `cuisineType`, `mealTypes`, and `isVegetarian` during capture/categorization, and add a new `AiBatchJobKind.FocusClassification` (`"focus_classification"`) batch job kind on `AiBatchCoordinatorService` so existing libraries are backfilled in cost-efficient Gemini batches during `search-reconciliation` / gap-fill.
- **Deterministic EN/FR fallback in `search_metadata.focuses`:** When `RecipeSearchDocumentBuilder` builds `recipe_search_documents.search_metadata`, it populates `"focuses"` from persisted `recipe.Focuses` when present, and otherwise falls back to a deterministic bilingual EN/FR classifier (`RecipeFocusClassifier`) with condiment/stock exclusions (`fish sauce`, `sauce de poisson`, `chicken broth`, `bouillon de poulet`, etc.) and an `isVegetarian` guard.
- **Fingerprint preservation:** Exclude `focuses` from `source_fingerprint` (keeping `CurrentSchemaVersion = 5`), so existing AI vector embeddings remain valid and never incur unnecessary re-embedding when focus classifications are added, backfilled, or reimported.
- **Export & import portability:** `recipes-export` preserves `focuses` in scrubbed `recipe.info` and writes `searchMetadata.focuses` in `search.index.json`; `recipes-import` (including `conflictPolicy: "overwrite"` and clean imports) hydrates `recipe.Focuses` from `recipe.info` (or falls back deterministically when importing older exports without `focuses`) and updates `recipe_search_documents.search_metadata.focuses` immediately with **zero AI calls**.
- **Non-AI structured Focus filtering:** In non-AI / lexical-fallback search, evaluate built-in Focus concepts against indexed `search_metadata.focuses` using **OR** semantics across multiple selected built-in Focus chips (matching Cuisines and Meal Types), keeping typed query text separate from built-in Focus concepts.

### Nearby Behavior That Must Remain Working
- AI-active semantic retrieval (`VectorSearchAsync`) and hybrid ranking continue unchanged.
- Existing `source_fingerprint` values and `SchemaVersion = 5` compatibility checks remain unchanged so compatible AI embeddings are still reused across exports, imports, and reconciliation.
- `vegetarian` Focus continues using `filters.vegetarianOnly` (`recipes.is_vegetarian`).
- Custom Focus concepts configured via `RecipeSearchFilters:Main` outside the five built-in IDs continue using existing lexical fallback.
- Typed lexical search without Focus concepts, GOTO membership filtering, and Explore browsing remain unchanged.

### Explicit Deferrals
- **Manual user editing UI for Focus tags:** Deferred; AI classification + deterministic fallback solves the non-AI search accuracy bug without adding new UI controls.
- **Applying structured `focuses` as a hard filter during AI-active semantic search:** Deferred; semantic search already handles bilingual focus concepts via embeddings, and changing AI ranking is out of scope for this bugfix.

## What Changes

- **Schema & model persistence:** Add nullable `recipes.focuses text[]`, extend `ai_batch_jobs` `job_kind` check constraint with `'focus_classification'`, and add `Focuses` to `Recipe` and `RecipeInfo`.
- **AI classification & AI batch backfill:** Extend `RecipeCategorizer` to return `focuses` alongside cuisine/meal/vegetarian facts, add `AiBatchJobKind.FocusClassification` + `FocusClassificationBatchResultHandler`, and enqueue missing focus classifications in `SearchReconciliationWorkflow` when AI is active.
- **Deterministic bilingual fallback & fingerprint isolation:** `RecipeSearchDocumentBuilder` populates `search_metadata.focuses` from `recipe.Focuses` (AI-classified) or `RecipeFocusClassifier` (deterministic EN/FR fallback) outside `source_fingerprint`, and `SearchReconciliationWorkflow` refreshes divergent `search_metadata` without invalidating compatible embeddings.
- **Export & import index update:** `recipes-export` preserves `focuses` in `recipe.info` and writes `searchMetadata.focuses` in `search.index.json`; `recipes-import` hydrates `recipe.Focuses` and updates `search_metadata.focuses` with zero AI calls while preserving compatible embeddings.
- **Non-AI structured focus filtering:** Non-AI / lexical-fallback search filters built-in Focus concepts against `search_metadata -> 'focuses'` with OR semantics (`jsonb_exists_any`), separating built-in Focus filtering from typed lexical query text.

## Capabilities

### New Capabilities

- None (extends existing search indexing, search retrieval, and recipe library export/import capabilities).

### Modified Capabilities

- `search-indexing`: Populate `search_metadata.focuses` from persisted AI-classified `focuses` or deterministic EN/FR fallback outside `source_fingerprint`, enqueue AI batch focus classification when AI is active and `focuses` is null, and refresh stale `search_metadata` during bounded reconciliation without invalidating compatible embeddings.
- `recipe-search`: Evaluate built-in Focus concepts in non-AI / lexical-fallback search against indexed `search_metadata.focuses` with OR semantics across multiple built-in Focus selections and clean separation from typed query text.
- `recipe-library-export`: Preserve `focuses` in scrubbed `recipe.info`, include `searchMetadata.focuses` in exported `search.index.json` sidecars, and hydrate/recompute `search_metadata.focuses` on import/reimport with zero AI calls while preserving embedding compatibility.

## Impact

- **Database & models:** `api/database/schema.sql`, `api/database/compatibility.d/` (idempotent upgrade SQL), `api/src/RecipeApi/Models/Recipe.cs`, `api/src/RecipeApi/Models/RecipeInfo.cs`, `api/src/RecipeApi/Models/AiBatchJob.cs`, `api/src/RecipeApi/Services/Recipes/RecipeInfoSyncService.cs`.
- **AI classification & batching:** `api/src/RecipeApi/Services/Categorization/RecipeCategorizer.cs`, `api/src/RecipeApi/Services/Processors/CategorizeRecipeProcessor.cs`, `api/src/RecipeApi/Services/Ai/Batch/FocusClassificationBatchResultHandler.cs` (new), `api/src/RecipeApi/Infrastructure/DependencyInjection/SearchServiceCollectionExtensions.cs`.
- **Backend indexing & portability:** `api/src/RecipeApi/Services/Search/RecipeFocusClassifier.cs` (new), `api/src/RecipeApi/Services/Search/RecipeSearchDocumentBuilder.cs`, `api/src/RecipeApi/Services/Search/SearchFingerprintService.cs`, `api/src/RecipeApi/Services/Search/SearchReconciliationWorkflow.cs`, `api/src/RecipeApi/Services/Portability/PortableRecipeEnvelopeBuilder.cs`, `api/src/RecipeApi/Services/Portability/PortableRecipeEnvelopeReader.cs`, `api/src/RecipeApi/Services/Management/RecipeLibraryImportService.cs`.
- **Backend search retrieval:** `api/src/RecipeApi/Services/Search/RecipeSearchService.cs`, `api/src/RecipeApi/Services/Search/RecipeSearchRetrievalService.cs`, `api/src/RecipeApi/Services/Search/RecipeLexicalSearchRepository.cs`, `api/src/RecipeApi/Services/Search/RecipeSearchPredicate.cs`.
- **API contract / Frontend:** No OpenAPI contract change and no frontend changes required (`pwa/src/components/recipes/RecipeFiltersSheet.tsx` already sends canonical English concept IDs for both EN and FR locales).

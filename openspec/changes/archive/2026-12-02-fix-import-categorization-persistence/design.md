# Design

## Context and Existing Ownership

For problem statement, commit history (`0ee175e4` → `a27448e1`), and scope, see `proposal.md`. Observed source ownership:

- **Import categorization (`api/src/RecipeApi/Services/Processors/CategorizeRecipeProcessor.cs`)**: Runs as `categorize_recipe` in `recipe-import.yaml`, `url-import.yaml`, `goto-synthesis.yaml`, and `recipe-description-regeneration.yaml`. Currently persists `Category`, `CuisineType`, `MealTypes`, and `IsVegetarian` **only** to `RecipeDbContext` (`db.SaveChangesAsync`), never calling `IRecipeStore` to update `recipe.info`. Also applies `SidesRegex` (`\b(side|side-dish|accompagnement|accompagnements|gravy|dressing|condiment|dip|salsa|vinaigrette|pesto)\b`) whenever `ProteinRegex` (`(chicken|beef|pork|salmon)`) misses, overriding even `Supper` mains to `Category = "Sides"`.
- **Readiness finalization (`api/src/RecipeApi/Services/Processors/RecipeReadyProcessor.cs`)**: Sets `IsDiscoverable`, `RotationSource = "AI"`, and `IsReady = true` in PostgreSQL under `RecipeRotation.LockAsync`. For retained PDFs only, `EnsureRetainedPdfReadinessAsync` reads `recipe.info` (still holding pre-categorization `null` fields written by `RecipeAgent.DoExtractRecipeAsync` in `api/src/RecipeApi/Services/Agents/RecipeAgent.cs`) and writes back **only** `info.IsReady = true`.
- **Restore (`api/src/RecipeApi/Services/Management/ManagementSeedService.cs`)**: `LoadRecipesFromStoreAsync` reads `recipe.info` (treating `RotationVersion == 0` as `RotationSource = "Unknown"`, `RotationHumanOff = false`, `CookedSuppressed = false`, `SupperSuitable = null`) and `SaveRestoredRecipesAsync` unconditionally overwrites existing DB columns (`Category`, `CuisineType`, `MealTypes`, `IsVegetarian`, `IsDiscoverable`, `RotationSource`, `SupperSuitable`).
- **Bundle import (`api/src/RecipeApi/Services/Recipes/RecipeShareBundleService.cs`)**: `ImportRecipeShareBundle` inserts `Recipe` with `IsDiscoverable = false` and never triggers categorization when `bundle.Recipe.Category` / `MealTypes` are absent.
- **Backfill precedent (`api/src/RecipeApi/Services/Processors/BackfillVegetarianClassificationProcessor.cs` + `api/src/RecipeApi/Workflows/vegetarian-classification-backfill.yaml`)**: Keyset-paginated batch coordinator (`BatchSize = 25`) queuing per-recipe workflows without modifying `Description`.

## Decisions and Tradeoffs

1. **Sync `recipe.info` in both `CategorizeRecipeProcessor` and `RecipeReadyProcessor` via `IRecipeStore` (reusing `RecipeMutationService.SynchronizeDetailMetadata` field mapping)**:
   - _Chosen_: Inject optional `IRecipeStore?` into `CategorizeRecipeProcessor` (keeping optional default `= null` so existing constructor callers/tests stay source-compatible) and synchronize `recipe.info` under `RecipeRotation.LockAsync` in both `CategorizeRecipeProcessor` and `RecipeReadyProcessor`. In `RecipeReadyProcessor`, keep `info.IsReady = true` gated on `source.pdf` existence per `openspec/specs/recipe-capture/spec.md`, while updating `Category`, `CuisineType`, `MealTypes`, `IsVegetarian`, `IsDiscoverable`, `RotationVersion = 1`, `RotationHumanOff`, `RotationSource`, `CookedSuppressed`, and `SupperSuitable` whenever `recipe.info` exists on disk.
   - _Alternative rejected_: Re-introducing `RecipeFilePublicationStore` solely for `CategorizeRecipe`/`RecipeReady` or expecting users to run `db-backup` after every import. Re-adding a partial journal adds complexity already removed in `a27448e1`, whereas relying on `db-backup` leaves every freshly imported recipe vulnerable until the next nightly `dreaming` run.
2. **Guard `ManagementSeedService.SaveRestoredRecipesAsync` on `RotationVersion == 0` empty classification files**:
   - _Chosen_: When `existing != null` already has non-null classification (`Category`, `MealTypes`, `CuisineType`, or `IsVegetarian`) and the incoming disk `Recipe` came from a `RotationVersion == 0` `recipe.info` whose classification fields are all null (`Category == null && CuisineType == null && (MealTypes == null || MealTypes.Length == 0) && IsVegetarian == null`), preserve `existing`'s classification and rotation columns.
   - _Tradeoff_: Explicit `db-backup` exports always set `RotationVersion = 1`, so intentional edits or cleared fields backed up with `RotationVersion = 1` still restore authoritatively.
3. **Restrict `Sides` heuristic so main-course primary slots survive condiment/sauce words**:
   - _Chosen_: Apply the `Sides` override in `CategorizeRecipeProcessor` only when `primaryMeal` is not an established main/breakfast/dessert slot (or when the LLM returned `null`/`"Sides"`/`"Appetizer"`/`"Snack"`), rather than letting English-only `ProteinRegex` override `Supper`/`Lunch` pasta, salad-meal, or French-titled dishes containing `pesto`, `dressing`, `vinaigrette`, `salsa`, `dip`, or `gravy`.
   - _Preservation boundary_: Standalone dips, dressings, sauces, and side dishes where the LLM picks `Sides`/`Appetizer`/`Snack` (or fails to pick a main slot) still receive `Sides`.
4. **Dedicated `categorize-recipe` + `recipe-categorization-backfill` workflows instead of `recipe-description-regeneration`**:
   - _Chosen_: Mirror `classify-recipe-vegetarian.yaml` + `vegetarian-classification-backfill.yaml` with `categorize-recipe.yaml` (single `CategorizeRecipe` task) and `recipe-categorization-backfill.yaml` (`BackfillRecipeCategorizationProcessor`, keyset-paginated over undeleted ready recipes where `Category == null || MealTypes == null || MealTypes.Length == 0`, with optional `force` parameter). When `CategorizeRecipeProcessor` updates an already-ready recipe (`recipe.IsReady`) whose `RotationHumanOff == false` and `RotationSource == "Unknown"`, it also reconciles `recipe.IsDiscoverable = RecipeRotation.Suitable(recipe) && !recipe.CookedSuppressed` and `recipe.RotationSource = "AI"`, plus publishes `AllSuggestionsInvalidated`.
   - _Alternative rejected_: Triggering `recipe-description-regeneration` on the 50 uncategorized recipes would overwrite existing descriptions and leave `is_discoverable = false` until Dreaming ran.

## First Observable Slice

The first vertical slice runs `CategorizeRecipeProcessor` + `RecipeReadyProcessor` on a captured PDF (and photo) recipe in PostgreSQL, verifies `recipe.info` on disk holds `Category`, `CuisineType`, `MealTypes`, `IsVegetarian`, `IsDiscoverable`, and `RotationVersion = 1`, and immediately invokes `ManagementRestoreService.RestoreAsync` **without** running `BackupAsync`—confirming all classification and Discovery eligibility fields survive in PostgreSQL (`recipe-capture` `Persist classification and rotation metadata to disk during import` and `data-backup-and-recovery` `Merge recipes without replacing unrelated stored state`).

## State, Concurrency and Recovery

- **Row locking across DB + `recipe.info` updates**: `CategorizeRecipeProcessor` acquires `RecipeRotation.LockAsync(db, recipeId, ct)` before reading `recipe`, committing DB classification/rotation changes, and updating `recipe.info` via `IRecipeStore` (matching `RecipeMutationService.SynchronizeDetailMetadata`), preventing stale categorization writes from overwriting newer human edits or Dreaming rotation changes.
- **Null-safe `recipe.info` merge**: If `recipeStore.ReadInfoAsync(recipeId, ct)` returns `null` (for example in unit tests without disk fixtures), DB persistence still commits cleanly without throwing.
- **Backfill idempotency & resumption**: `BackfillRecipeCategorizationProcessor` uses keyset pagination (`OrderBy(r => r.Id)`, `BatchSize = 25`, `cursor` parameter) and filters `r.DeletedAt == null && r.IsReady && (force || r.Category == null || r.MealTypes == null || r.MealTypes.Length == 0)`. Interrupted batches can be re-triggered safely without re-queuing already categorized recipes.

## Persistence and Side Effects

- Transaction boundary: PostgreSQL row updates commit inside `RecipeRotation.LockAsync`, and `IRecipeStore.WriteInfoAsync` updates the corresponding `data/recipes/<id>/recipe.info` file before releasing the lock.
- Downstream side effects: When `CategorizeRecipeProcessor` changes `IsDiscoverable` on an already-ready recipe, publishing `PublishAllSuggestionsInvalidatedAsync()` and enqueueing `index-recipe-search` (or leaving nightly `search-reconciliation`) keeps Discovery and Search aligned.
- Bundle intake (`ImportRecipeShareBundle`): Triggers `categorize-recipe` in a best-effort `try/catch` after `db.SaveChangesAsync()` (matching `PdfCaptureService`), so workflow broker unavailability does not fail bundle import.

## Operational Diagnosis

- `CategorizeRecipeProcessor` logs structured `(Category, CuisineType, MealTypes, IsDiscoverable)` on completion and `IRecipeStore` read/write warnings if disk metadata is missing.
- `BackfillRecipeCategorizationProcessor` returns `{ TotalReady, UncategorizedRemaining, Queued, NextCursor }` in `workflow_tasks.result` so operators inspecting `GET /api/workflows/instances/{instanceId}` can observe backfill progress across batches without inspecting PostgreSQL directly.

# Design

## Context and Existing Ownership

For motivation, compatibility boundaries, and affected capability scope, see `proposal.md`. Observed ownership and current `recipe.Category` dependencies in source:

- **PostgreSQL schema & view (`api/database/schema.sql`, `api/database/compatibility.sql`)**: `recipes.category` (`text`), `idx_recipes_discovery_lookup` on `(category, id) WHERE (is_discoverable = true)`, and `vw_discovery_recipes` (which projects `r.category`) own persisted recipe rows and discovery read projections. `RecipeDbContext` (`api/src/RecipeApi/Data/RecipeDbContext.cs`), `Recipe` (`api/src/RecipeApi/Models/Recipe.cs`), and `DiscoveryRecipe` (`api/src/RecipeApi/Models/DiscoveryRecipe.cs`) map those columns.
- **API contracts & DTOs (`specs/openapi/paths/discovery.yaml`, `specs/openapi/schemas/recipes.yaml`, `specs/openapi/schemas/schedule.yaml`, `specs/openapi/paths/recipes.yaml`, `specs/openapi.yaml`)**: `RecipeDto` (`api/src/RecipeApi/Dto/RecipeDto.cs`) exposes `category` via `RecipeMapper` (`api/src/RecipeApi/Services/Recipes/RecipeMapper.cs`); `GET /api/discovery` binds `[FromQuery] string? category` in `DiscoveryController` (`api/src/RecipeApi/Controllers/DiscoveryController.cs`); `RecipeShareRecipeDto` (`api/src/RecipeApi/Dto/ImportedRecipeDto.cs`) carries `Category` for share export/import.
- **Categorization, rotation & discovery (`api/src/RecipeApi/Services/`)**:
  - `CategorizeRecipeProcessor` (`Processors/CategorizeRecipeProcessor.cs`) runs the LLM prompt (`mealTypes`, `primaryMealType`, `cuisineType`, `isVegetarian`) and the tightened `Sides` heuristic, then writes both `Category` and `MealTypes` to PostgreSQL and `recipe.info` (`RecipeReadyProcessor` in `Processors/RecipeReadyProcessor.cs` syncs the same fields).
  - `BackfillRecipeCategorizationProcessor` (`Processors/BackfillRecipeCategorizationProcessor.cs`) queues `categorize-recipe` where `Category == null || MealTypes == null || MealTypes.Length == 0`.
  - `RecipeRotation` (`RecipeRotation.cs`), `VotingSession` (`VotingSession.cs`), and `DiscoveryService` (`DiscoveryService.cs`) fall back to `Category == "Supper"` when `SupperSuitable` is `null`; `DiscoveryService` filters non-`Supper` queries with `r.Category == category`.
- **Editing & sharing (`api/src/RecipeApi/Services/Recipes/`)**: `RecipeMutationService.ApplyEditableDetailFields` (`RecipeMutationService.cs`) writes `recipe.Category = "Supper"` only when `dto.MealTypes.Length == 0` and never updates `Category` otherwise. `RecipeShareBundleService` (`RecipeShareBundleService.cs`) exports `recipe.Category` and triggers `categorize-recipe` on import when `Category` is blank or `MealTypes` is empty.
- **Search & similarity (`api/src/RecipeApi/Services/`)**: `RecipeSearchDocumentBuilder` (`RecipeSearchDocumentBuilder.cs`, `CurrentSchemaVersion = 4`) writes `"category"` into search metadata and lexical document text. `RecipeSimilarityScorer` (`RecipeSimilarityScorer.cs`) weights `Category` at `0.10` alongside `MealTypes` at `0.05`. `RecipeSearchService` (`RecipeSearchService.cs`) passes `recipe.Category` to similarity scoring, lexical fallback terms, and `similarity.category` diagnostic score entries.
- **Backup, restore & historical immutability (`api/src/RecipeApi/Services/`)**:
  - `ManagementBackupService` (`Management/ManagementBackupService.cs`) and `RecoverySnapshotService.Restore.cs` write `Category` into `recipe.info`.
  - `ManagementSeedService` (`Management/ManagementSeedService.cs`) reads `recipe.info` (`info.Category`) and `recipe.json` (`category`), and guards `RotationVersion == 0` empty classification merges.
  - `RecoverySnapshotService.Demo.cs` (`NormalizeDemoRows`) reads `row["category"]` when resetting `cooked_suppressed` recipes in demo snapshots.
  - `StructuredRecipeContentStore.History.cs` (`RecipePublicationFields`) and `RecipePhysicalLifecycle.cs` (`RetainedRecipe`) deserialize persisted JSON snapshots with `JsonUnmappedMemberHandling.Disallow` and verify `BaselineHash` / `HistoryHash`.
- **PWA & E2E (`pwa/`)**: `getDiscoveryStack` (`pwa/src/lib/api/discovery.ts`) calls `GET /api/discovery?category=Supper`; `RecipeStackCard.tsx`, `DiscoveryCard.tsx`, and `RecipesStackView.tsx` carry unused `category` props; `useRecipeDraftReconciliation.ts` (`resolveMealTypes`) reads `source.category` only as a fallback when `mealTypes` is empty.

## Decisions and Tradeoffs

1. **Pre-drop `meal_types` backfill and schema migration in `api/database/compatibility.sql` + `api/database/schema.sql`**:
   - _Chosen_: Before dropping `recipes.category`, run an idempotent `DO $$` block in `api/database/compatibility.sql` that populates `meal_types` from `category` for any row where `category IS NOT NULL AND (meal_types IS NULL OR cardinality(meal_types) = 0)` (mapping `'Dinner'` case-insensitively to `'Supper'` and preserving valid meal types), drops `idx_recipes_discovery_lookup`, replaces `vw_discovery_recipes` without `r.category`, and drops `recipes.category` (`ALTER TABLE recipes DROP COLUMN IF EXISTS category`). Update `api/database/schema.sql` to omit `recipes.category`, drop `idx_recipes_discovery_lookup`, and update `vw_discovery_recipes` (optionally retaining a GIN or Supper-oriented index only if query benchmarks require one; existing small household table size does not justify speculative index additions).
   - _Alternative rejected_: Dropping `recipes.category` without backfilling `meal_types` first, which would orphan any legacy row that had `category` set while `meal_types` was null/empty. Also rejected keeping `recipes.category` as a generated/derived column, which perpetuates schema, DTO, and search bloat.

2. **Preserve `Category` on historical immutable record types only (`StructuredRecipeContentStore.History.cs`, `RecipePhysicalLifecycle.cs`)**:
   - _Chosen_: Keep `string? Category = null` on `RecipePublicationFields` (`StructuredRecipeContentStore.History.cs`) and `RetainedRecipe` (`RecipePhysicalLifecycle.cs`). `Observe(Recipe)` and `RestoreObservation` omit mapping `Category` onto live `Recipe` rows (new observations record `Category: null`), while existing `structured_recipe_operations` and `recipe_physical_deletions` JSON blobs containing `"category": "..."` continue to pass `JsonUnmappedMemberHandling.Disallow` and exact `BaselineHash`/`HistoryHash` verification.
   - _Alternative rejected_: Removing `Category` from `RecipePublicationFields` and `RetainedRecipe` or rewriting stored historical JSON rows. Removing the property would fail deserialization or alter SHA hashes for every historical edit/deletion record created prior to this change.

3. **Fold search & similarity onto `MealTypes` and bump search schema version (`4` -> `5`)**:
   - _Chosen_: Remove `category` from `RecipeSearchDocumentBuilder` metadata and text and increment `CurrentSchemaVersion` from `4` to `5` so `search-reconciliation` automatically detects stale documents (`SchemaVersion < 5`) and rebuilds them without requiring a manual wipe. In `RecipeSimilarityScorer`, remove `Category` from `RecipeSimilarityInput`, `RecipeSimilarityScore`, and `RecipeSimilarityWeights`, folding its `0.10` weight into `MealTypes` (`0.05` -> `0.15`, preserving sum `1.00`: `0.40 + 0.25 + 0.10 + 0.15 + 0.05 + 0.05 = 1.00`). Remove `similarity.category` from `RecipeSearchService` score dictionaries and `source.Category` from `BuildSimilarLexicalQuery`.
   - _Alternative rejected_: Keeping `CurrentSchemaVersion` at `4`, which would leave stale `"category"` metadata inside indexed search documents until an unrelated recipe edit occurred.

4. **Replace `category` with `mealType` on `GET /api/discovery` and keep share-bundle import backward-compatible**:
   - _Chosen_: Replace `[FromQuery] string? category` with `[FromQuery] string? mealType` in `DiscoveryController` and `DiscoveryService.GetRecipesForDiscoveryAsync`. When `mealType == "Supper"`, apply `r.SupperSuitable ?? (r.MealTypes != null && r.MealTypes.Contains("Supper"))`; for any other non-empty `mealType`, filter with `r.MealTypes != null && r.MealTypes.Contains(mealType)`. Update `specs/openapi/paths/discovery.yaml` (`mealType` query param), remove `category` from `RecipeDto` (`specs/openapi/schemas/recipes.yaml`), rebundle `specs/openapi.yaml`, and regenerate the Kiota client (`pwa/src/lib/api/generated/`). Keep `category` absent in `RecipeShareBundleService.ExportRecipeShareBundle` (and omit it from `specs/openapi/paths/recipes.yaml` export example) while keeping optional `Category` on `RecipeShareRecipeDto` (`specs/openapi/schemas/schedule.yaml` + `api/src/RecipeApi/Dto/ImportedRecipeDto.cs`) strictly as an import fallback when `MealTypes` is null/empty.
   - _Alternative rejected_: Leaving `GET /api/discovery?category=Supper` as a permanently misnamed query parameter or breaking imports of older `.txt` share bundles exported before this change.

5. **Shared helper for legacy `category`-to-`MealTypes` fallback**:
   - _Chosen_: Expose a shared `MealTypeMapping` helper (reusing `CategorizeRecipeProcessor`'s 9-value `ValidMealTypes` and `"Dinner"` -> `"Supper"` normalization) used by `CategorizeRecipeProcessor`, `ManagementSeedService` (reading legacy `recipe.info` / `recipe.json` `category`), and `RecipeShareBundleService.ImportRecipeShareBundle` (reading legacy `bundle.Recipe.Category`). When `MealTypes` is null or empty and legacy `category` maps to a valid meal type, populate `MealTypes = [mapped]` (and in `RecipeShareBundleService`, skip queuing `categorize-recipe` only if `MealTypes` is now non-empty; otherwise queue `categorize-recipe`).
   - _Alternative rejected_: Duplicating `"Dinner"` -> `"Supper"` and 9-value validation across three services.

6. **Categorization & backfill simplification**:
   - _Chosen_: In `CategorizeRecipeProcessor`, keep `MealTypes` as the single slot-classification array: when the tightened `Sides` heuristic triggers, ensure `"Sides"` is included in `MealTypes` alongside any mapped primary slot; otherwise ensure `mappedPrimaryMeal ?? "Supper"` is in `MealTypes`. Remove `Category` assignment from `CategorizeRecipeProcessor`, `RecipeReadyProcessor`, `RecipeMutationService`, `ManagementBackupService`, `RecipeInfo` (new writes), and `RecoverySnapshotService.Demo.cs`. Update `BackfillRecipeCategorizationProcessor` to filter ready undeleted recipes where `force || recipe.MealTypes == null || recipe.MealTypes.Length == 0`.

## First Observable Slice

The first vertical slice updates the OpenAPI contract + Kiota client and applies the PostgreSQL schema migration (`compatibility.sql` + `schema.sql`), EF Core models (`Recipe`, `DiscoveryRecipe`, `RecipeDbContext`), and historical replay records (`StructuredRecipeContentStore.History.cs`, `RecipePhysicalLifecycle.cs`) against real PostgreSQL:

- **Entry point & boundary:** `compatibility.sql` / `schema.sql` executed against PostgreSQL, verified through real EF Core queries (`RecipeDbContext`), `DiscoveryService.GetRecipesForDiscoveryAsync(memberId, mealType: "Supper")`, and `StructuredRecipeContentStore.ValidateOriginalOperation` / `RecipePhysicalLifecycle` integration tests.
- **Observable result:** Legacy rows with `category = 'Dinner'` and empty `meal_types` gain `meal_types = ['Supper']` prior to dropping `recipes.category`; `vw_discovery_recipes` returns Supper-suitable rows without `category`; historical structured-edit and physical-deletion records containing `"category"` still pass hash verification.

## State, Concurrency and Recovery

- **Row locking & sync:** `CategorizeRecipeProcessor`, `RecipeReadyProcessor`, `RecipeMutationService`, and `ManagementSeedService` retain `RecipeRotation.LockAsync` around DB + `recipe.info` updates; dropping `Category` from those payloads preserves identical concurrency and conflict semantics.
- **Legacy `RotationVersion == 0` guard in `ManagementSeedService`:** Unbacked-up `RotationVersion == 0` classification preservation checks `string.IsNullOrWhiteSpace(info.CuisineType) && (info.MealTypes is null || info.MealTypes.Length == 0) && info.IsVegetarian is null` AND absence of a valid legacy `info.Category` / `recipe.json` `category` fallback.
- **Backfill idempotency:** `BackfillRecipeCategorizationProcessor` remains keyset-paginated (`OrderBy(r => r.Id)`, `BatchSize = 25`), matching `MealTypes == null || MealTypes.Length == 0` unless `force = true`.

## Compatibility, Rollout and Reversal

- **Migration order:** Apply `api/database/compatibility.sql` and `api/database/schema.sql` (including the pre-drop `meal_types` backfill) before rolling out the updated API binary that no longer maps `recipes.category`. Because `compatibility.sql` drops `recipes.category`, schema rollout is forward-only unless restoring from a pre-migration exact snapshot or legacy backup.
- **Exact recovery snapshots:** Pre-drop exact-recovery snapshots are rejected by exact-recovery's schema fingerprint preflight (consistent with `docs/operations/recipe-servings-backfill.md`); legacy merge restore (`ManagementSeedService`) remains the supported fallback and translates legacy `category` in `recipe.info` / `recipe.json` into `MealTypes`.
- **Search reindex after deploy:** Because `RecipeSearchDocumentBuilder.CurrentSchemaVersion` bumps from `4` to `5`, trigger `POST /api/workflows/search-reconciliation/trigger` after deployment (or allow nightly `dreaming` to run it) so existing search documents drop `"category"` from stored metadata and lexical text.
- **Demo mode baseline:** Re-capture the demo baseline if exact demo snapshots predate the `recipes.category` column drop; `RecoverySnapshotService.Demo.cs` handles `meal_types` + `supper_suitable` without requiring `row["category"]`.

## Operational Diagnosis

- `CategorizeRecipeProcessor` logs `(CuisineType, MealTypes, IsDiscoverable)` on completion without `Category`.
- `RecipeSearchService` diagnostics omit `similarity.category` and report `similarity.meal-types` with the consolidated `0.15` weight.

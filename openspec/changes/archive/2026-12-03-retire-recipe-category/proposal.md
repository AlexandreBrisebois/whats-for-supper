# Proposal

## Why

`recipe.Category` is a redundant single-value leftover from before `MealTypes` (which shares the identical 9-value vocabulary: `Breakfast`, `Brunch`, `Snack`, `Lunch`, `Supper`, `Sides`, `Dessert`, `Appetizer`, `Beverage`) and `SupperSuitable` existed, and before Discovery was pinned to `Supper`. Observed in source today:

- The PWA never renders `category` (`RecipeStackCard` in `pwa/src/components/recipes/RecipeStackCard.tsx` and `DiscoveryCard` in `pwa/src/components/discovery/DiscoveryCard.tsx` declare unused `category` props; `useRecipeDraftReconciliation` in `pwa/src/components/recipes/detail/useRecipeDraftReconciliation.ts` only reads it as a legacy fallback when `mealTypes` is empty).
- Editing a recipe's `MealTypes` in `RecipeMutationService.ApplyEditableDetailFields` (`api/src/RecipeApi/Services/Recipes/RecipeMutationService.cs`) leaves `recipe.Category` stale unless `mealTypes` is empty, creating silent drift between `Category` and `MealTypes`.
- `RecipeSearchDocumentBuilder` (`api/src/RecipeApi/Services/RecipeSearchDocumentBuilder.cs`) and `RecipeSimilarityScorer` (`api/src/RecipeApi/Services/RecipeSimilarityScorer.cs`) double-count `Category` alongside `MealTypes`.

## Outcome and Scope

Retire `recipe.Category` across the PostgreSQL schema, API contracts, domain/search/rotation/discovery/backup services, and PWA client while preserving historical operation/deletion replay integrity and read-only legacy import/restore fallback into `MealTypes`.

### Compatibility and Exclusions

- **Legacy read-only fallback on import/restore:** `ManagementSeedService` (for older `recipe.info` / `recipe.json` backups) and `RecipeShareBundleService.ImportRecipeShareBundle` (for older share bundles) continue to accept an optional legacy `category` field strictly as a read-only migration fallback to populate `MealTypes` (mapping `"Dinner"` to `"Supper"` and validating against the 9 meal-type values) when `MealTypes` is null or empty. New exports (`ManagementBackupService`, `RecipeShareBundleService.ExportRecipeShareBundle`) stop emitting `category`.
- **Historical immutability preserved:** `StructuredRecipeContentStore.History.cs` (`RecipePublicationFields`) and `RecipePhysicalLifecycle.cs` (`RetainedRecipe`) enforce `JsonUnmappedMemberHandling.Disallow` and SHA-based hash checks over stored historical JSON. Both retain optional legacy `Category` properties so existing `structured_recipe_operations` and `recipe_physical_deletions` records continue to validate without breaking historical hashes.
- **Discovery API query filter:** `GET /api/discovery` replaces its `category` query parameter with `mealType` (using `SupperSuitable ?? MealTypes.Contains("Supper")` when omitted or `Supper`, and `MealTypes.Contains(mealType)` for other values).
- **Explicitly excluded:** Grocery aisle/food categorization (`grocery_section`, `data/app/ingredient-categories.csv`, `FoodsController`, `reclassifyFoodCategory`, and grocery CSV backup/restore) is unrelated to `recipe.Category` and remains untouched.

## What Changes

- **BREAKING (Database schema):** Backfill `meal_types` from `recipes.category` in `api/database/compatibility.sql` for any row with null/empty `meal_types` (mapping `'Dinner'` to `'Supper'`), drop `idx_recipes_discovery_lookup`, rebuild `vw_discovery_recipes` without `category`, and drop `recipes.category` from `api/database/compatibility.sql` and `api/database/schema.sql`.
- **BREAKING (OpenAPI & DTOs):** Remove `category` from `RecipeDto` (`specs/openapi/schemas/recipes.yaml`) and replace the `category` query parameter on `GET /api/discovery` with `mealType` (`specs/openapi/paths/discovery.yaml`). Keep `category` absent from newly exported `RecipeShareRecipeDto` payloads while tolerating it on share-bundle import (`specs/openapi/schemas/schedule.yaml` / `specs/openapi/paths/recipes.yaml`), rebundle `specs/openapi.yaml`, and regenerate the Kiota client (`pwa/src/lib/api/generated/`).
- **Backend services & processors:** Remove `Category` from `Recipe`, `DiscoveryRecipe`, `RecipeInfo` (new writes; `ManagementSeedService` tolerates legacy `category` in JSON on restore), `RecipeMapper`, `RecipeRotation`, `VotingSession`, `DiscoveryService`, `CategorizeRecipeProcessor`, `RecipeReadyProcessor`, `BackfillRecipeCategorizationProcessor`, `RecipeMutationService`, `ManagementBackupService`, and `RecoverySnapshotService`.
- **Search & Similarity:** Remove `category` from `RecipeSearchDocumentBuilder` metadata and text (bumping `CurrentSchemaVersion` from `4` to `5`), remove `Category` and `similarity.category` from `RecipeSimilarityScorer` / `RecipeSearchService`, and fold the `0.10` `Category` similarity weight into `MealTypes` (`0.05` -> `0.15`, preserving `1.00` total weight).
- **PWA & E2E:** Update `pwa/src/lib/api/discovery.ts` (`GET /api/discovery?mealType=Supper`), `pwa/src/lib/api/recipes.ts`, `pwa/src/components/recipes/RecipeStackCard.tsx`, `pwa/src/components/discovery/DiscoveryCard.tsx`, `pwa/src/app/(app)/recipes/experience/RecipesStackView.tsx`, `pwa/src/components/recipes/detail/useRecipeDraftReconciliation.ts` (defaulting empty `mealTypes` to `['Supper']`), `pwa/e2e/mock-api.ts`, and affected unit/E2E tests.

## Capabilities

### New Capabilities

<!-- None; all behavior changes belong to existing capability owners. -->

### Modified Capabilities

- `recipe-capture`: Persist and backfill classification using `mealTypes`, `cuisineType`, `isVegetarian`, and rotation metadata without `category`; drop `category` as a capture/backfill/share-bundle trigger condition (except legacy share-bundle fallback).
- `recipe-editing`: Remove `category` fallback initialization in detail edit drafts and remove `category` assignment when saving empty `mealTypes` in `PATCH /api/recipes/{id}`.
- `recipe-discovery`: Replace `category` query filtering on `GET /api/discovery` with `mealType` (`mealType=Supper` for the Discovery queue) and evaluate eligibility solely from `SupperSuitable` and `MealTypes`.
- `household-live-updates`: Update connected Discovery queue loading reference from `GET /api/discovery?category=Supper` to `GET /api/discovery?mealType=Supper`.
- `recipe-rotation`: Replace `category` references in supper suitability evaluation with `mealTypes` and `SupperSuitable`.
- `recipe-search`: Fold `category` similarity weighting and lexical query terms into `mealTypes` without emitting `similarity.category`.
- `data-backup-and-recovery`: Stop requiring `category` on `recipe.info` exports/guards while retaining read-only legacy `category`-to-`mealTypes` fallback when restoring older `recipe.info`/`recipe.json` backups, and reject pre-drop exact-recovery snapshots via schema fingerprint preflight.

## Impact

- **Database:** `api/database/compatibility.sql`, `api/database/schema.sql`.
- **OpenAPI & generated client:** `specs/openapi/schemas/recipes.yaml`, `specs/openapi/schemas/schedule.yaml`, `specs/openapi/paths/discovery.yaml`, `specs/openapi/paths/recipes.yaml`, `specs/openapi.yaml`, `pwa/src/lib/api/generated/`.
- **Backend (`api/src/RecipeApi/` & `api/src/RecipeApi.Tests/`):** `Models/Recipe.cs`, `Models/DiscoveryRecipe.cs`, `Models/RecipeInfo.cs`, `Data/RecipeDbContext.cs`, `Dto/RecipeDto.cs`, `Services/RecipeRotation.cs`, `Services/VotingSession.cs`, `Services/DiscoveryService.cs`, `Services/Processors/CategorizeRecipeProcessor.cs`, `Services/Processors/RecipeReadyProcessor.cs`, `Services/Processors/BackfillRecipeCategorizationProcessor.cs`, `Services/Recipes/RecipeMutationService.cs`, `Services/Recipes/RecipeMapper.cs`, `Services/Recipes/RecipeShareBundleService.cs`, `Services/RecipeSearchDocumentBuilder.cs`, `Services/RecipeSimilarityScorer.cs`, `Services/RecipeSearchService.cs`, `Services/Management/ManagementBackupService.cs`, `Services/Management/ManagementSeedService.cs`, `Services/RecoverySnapshotService.Demo.cs`, `Services/RecoverySnapshotService.Restore.cs`, `Services/StructuredRecipeContentStore.History.cs` (compat property retained), `Services/RecipePhysicalLifecycle.cs` (compat property retained), `api/src/RestClient/`.
- **Frontend & E2E (`pwa/`):** `src/lib/api/discovery.ts`, `src/lib/api/recipes.ts`, `src/components/recipes/RecipeStackCard.tsx`, `src/components/discovery/DiscoveryCard.tsx`, `src/app/(app)/recipes/experience/RecipesStackView.tsx`, `src/components/recipes/detail/useRecipeDraftReconciliation.ts`, `pwa/e2e/mock-api.ts`, and affected unit/Playwright test suites.

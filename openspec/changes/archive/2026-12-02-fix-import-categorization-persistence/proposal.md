# Proposal

## Why

Commit `a27448e1` removed `RecipeFilePublicationStore` from `CategorizeRecipeProcessor` (`api/src/RecipeApi/Services/Processors/CategorizeRecipeProcessor.cs`) and `RecipeReadyProcessor` (`api/src/RecipeApi/Services/Processors/RecipeReadyProcessor.cs`) without adding `IRecipeStore` `recipe.info` persistence. As a result, newly imported recipes retain `null` classification and `isDiscoverable: false` in `recipe.info` on disk until a later `db-backup` runs—so when `db-restore` runs before `db-backup` (as happened on `2026-12-02` for 50 PDF recipes captured on `2026-11-30`), `ManagementSeedService` overwrites PostgreSQL with `null` classification and `is_discoverable = false`, permanently excluding those suppers from Discovery. In addition, `CategorizeRecipeProcessor.SidesRegex` falsely overrides main courses mentioning `pesto`, `dressing`, or `salsa` to `Category = "Sides"`, and `RecipeShareBundleService.ImportRecipeShareBundle` leaves imported bundles uncategorized when bundle metadata lacks `Category` or `MealTypes`.

## Outcome and Scope

Captured recipes (PDF, photo, URL, Go-To synthesis, and share bundles without prior categorization) persist their classification and `rotationVersion: 1` rotation facts to `recipe.info` immediately during categorization and readiness finalization so `db-restore` preserves Discovery eligibility without waiting for `db-backup`; main courses mentioning sauces/condiments are not misclassified as `Sides`; and a non-destructive backfill workflow recovers ready recipes missing `category` or `meal_types` without overwriting their descriptions.

### Exclusions

- Retains the existing rule that `RecipeReadyProcessor` writes `isReady` to `recipe.info` only when retained `source.pdf` exists (`openspec/specs/recipe-capture/spec.md`).
- Does not change `GET /api/discovery` or Discovery UI behavior (handled separately in `remove-discovery-categories`).
- Does not modify existing `description` text during categorization backfill (unlike `recipe-description-regeneration.yaml`).

## What Changes

- Persist `Category`, `CuisineType`, `MealTypes`, and `IsVegetarian` to `recipe.info` in `CategorizeRecipeProcessor` under `RecipeRotation.LockAsync` (and reconcile `IsDiscoverable` / `RotationSource = "AI"` / `RotationVersion = 1` when categorizing an already-ready `RotationSource == "Unknown"` recipe).
- Sync classification and rotation metadata (`Category`, `CuisineType`, `MealTypes`, `IsVegetarian`, `IsDiscoverable`, `RotationVersion = 1`, `RotationHumanOff`, `RotationSource`, `CookedSuppressed`, `SupperSuitable`) to `recipe.info` in `RecipeReadyProcessor` whenever `recipe.info` exists on disk, while keeping `info.IsReady = true` scoped to retained PDF sources.
- Guard `ManagementSeedService.SaveRestoredRecipesAsync` (`api/src/RecipeApi/Services/Management/ManagementSeedService.cs`) so merging an unbacked-up `RotationVersion == 0` `recipe.info` whose `Category`, `MealTypes`, `CuisineType`, and `IsVegetarian` are all `null` preserves existing non-null DB classification and rotation fields.
- Tighten `CategorizeRecipeProcessor`'s `Sides` override so main-meal primary slots (`Supper`, `Lunch`, `Breakfast`, `Brunch`, `Dessert`) or non-English/vegetarian/sausage/seafood mains mentioning `pesto`, `dressing`, `vinaigrette`, `salsa`, `dip`, or `gravy` are not overridden to `Sides`.
- Enqueue `categorize-recipe` in `RecipeShareBundleService.ImportRecipeShareBundle` when an imported share bundle has null/empty `Category` or `MealTypes`.
- Add `categorize-recipe.yaml` and keyset-paginated `recipe-categorization-backfill.yaml` (`BackfillRecipeCategorizationProcessor`) workflows so ready undeleted recipes missing `Category` or `MealTypes` can be categorized and synced to `recipe.info` without modifying `Description`.

## Capabilities

### New Capabilities

### Modified Capabilities

- `recipe-capture`: persist classification and rotation facts to `recipe.info` during categorization and readiness finalization, prevent condiment keywords from overriding main-course categories to `Sides`, and support non-destructive categorization backfill for uncategorized ready recipes.
- `data-backup-and-recovery`: preserve existing database classification and rotation facts when `db-restore` merges a legacy/unbacked-up `RotationVersion == 0` `recipe.info` whose classification fields are all null.

## Impact

- **Backend (`api/src/RecipeApi/`)**: `Services/Processors/CategorizeRecipeProcessor.cs`, `Services/Processors/RecipeReadyProcessor.cs`, `Services/Processors/BackfillRecipeCategorizationProcessor.cs` (new), `Services/Management/ManagementSeedService.cs`, `Services/Recipes/RecipeShareBundleService.cs`, `Workflows/categorize-recipe.yaml` (new), `Workflows/recipe-categorization-backfill.yaml` (new), `Program.cs` (processor DI registration).
- **Tests (`api/src/RecipeApi.Tests/`)**: new/updated PostgreSQL integration and processor unit tests covering import-to-restore round trips without `db-backup`, `SidesRegex` preservation, bundle categorization, and `recipe-categorization-backfill`.
- **No OpenAPI or PWA changes**: `specs/openapi/` and `pwa/` are unaffected.

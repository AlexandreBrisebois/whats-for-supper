## MODIFIED Requirements

### Requirement: Execute per-recipe rebuild pipeline with explicit rebuild mode

The system SHALL execute `recipe-rebuild` as a deterministic task DAG that upgrades or rebuilds a single recipe to Schema.org Recipe v3 without creating synthetic import-report records.

#### Scenario: Execute full per-recipe rebuild DAG

- **WHEN** `recipe-rebuild` runs for a recipe with `rebuildMode` (`"upgrade-v3"` or `"force-rebuild"`) and `regenerateHero`
- **THEN** it executes `ConvertPdf` (when `source.pdf` exists), `ExtractRecipe` or synthesized text upgrade, `GenerateHero` (only when `hero.webp` is missing or `regenerateHero` is `true`), `SyncRecipe`, `CategorizeIngredients`, `CategorizeRecipe`, `RecipeReady`, and `QueueRecipeSearchIndex` in dependency order without invoking a separate `ClassifyRecipeVegetarian` step

#### Scenario: Bypass replay skip without synthetic import reports

- **WHEN** `ExtractRecipe` or `SynthesizeRecipe` executes with an explicit `rebuildMode` for a recipe that already has `structured_content`
- **THEN** it performs the requested `"upgrade-v3"` or `"force-rebuild"` publication directly without requiring or creating a `RecipeImportReport` row

## ADDED Requirements

### Requirement: Retire standalone vegetarian classification workflow while preserving history validation

The system SHALL NOT register or expose `classify-recipe-vegetarian`, `ClassifyRecipeVegetarian`, or `VegetarianClassificationStatus` as active workflows or processors, while continuing to validate persisted historical `"ClassifyRecipeVegetarian"` task receipts.

#### Scenario: Standalone vegetarian workflow is no longer registered

- **WHEN** the API starts and loads workflow definitions and registered processors
- **THEN** neither `classify-recipe-vegetarian` nor `ClassifyRecipeVegetarian` nor `VegetarianClassificationStatus` is present

#### Scenario: Historical vegetarian classification receipts remain valid

- **WHEN** workflow history formatting validates a persisted historical `"ClassifyRecipeVegetarian"` task with a consistent `classified`, `not-found`, `unknown-no-ingredients`, or `unknown-insufficient-ingredients` outcome
- **THEN** validation succeeds without requiring an active `ClassifyRecipeVegetarian` processor

#### Scenario: Inconsistent historical vegetarian classification receipt rejected

- **WHEN** workflow history formatting validates a persisted historical `"ClassifyRecipeVegetarian"` task whose `outcome` disagrees with the presence or type of `isVegetarian`
- **THEN** validation fails with an invalid-data error

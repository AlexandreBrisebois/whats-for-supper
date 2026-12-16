## ADDED Requirements

### Requirement: Orchestrate corpus rebuilds in cursor-paginated batches

The system SHALL execute `recipe-corpus-rebuild` as a cursor-paginated workflow that enqueues bounded batches of per-recipe `recipe-rebuild` workflows and chains subsequent batches until all eligible recipes are queued.

#### Scenario: Chain next batch when batch size is reached

- **WHEN** `recipe-corpus-rebuild` processes a batch equal to `batchSize` (default `15`)
- **THEN** it enqueues `recipe-rebuild` for each recipe in the batch and chains a follow-up `recipe-corpus-rebuild` instance starting after the last `recipeId` cursor

#### Scenario: Respect workflow worker concurrency throttles

- **WHEN** multiple `recipe-rebuild` instances are queued concurrently
- **THEN** `WorkflowWorker` enforces the existing processor semaphores (`ExtractRecipe`, `GenerateHero`, `SyncRecipe`) across all active tasks

### Requirement: Execute per-recipe rebuild pipeline with explicit rebuild mode

The system SHALL execute `recipe-rebuild` as a deterministic task DAG that upgrades or rebuilds a single recipe to Schema.org Recipe v3 without creating synthetic import-report records.

#### Scenario: Execute full per-recipe rebuild DAG

- **WHEN** `recipe-rebuild` runs for a recipe with `rebuildMode` (`"upgrade-v3"` or `"force-rebuild"`) and `regenerateHero`
- **THEN** it executes `ConvertPdf` (when `source.pdf` exists), `ExtractRecipe` or synthesized text upgrade, `GenerateHero` (only when `hero.webp` is missing or `regenerateHero` is `true`), `SyncRecipe`, `CategorizeIngredients`, `CategorizeRecipe`, `ClassifyRecipeVegetarian`, `RecipeReady`, and `QueueRecipeSearchIndex` in dependency order

#### Scenario: Bypass replay skip without synthetic import reports

- **WHEN** `ExtractRecipe` or `SynthesizeRecipe` executes with an explicit `rebuildMode` for a recipe that already has `structured_content`
- **THEN** it performs the requested `"upgrade-v3"` or `"force-rebuild"` publication directly without requiring or creating a `RecipeImportReport` row

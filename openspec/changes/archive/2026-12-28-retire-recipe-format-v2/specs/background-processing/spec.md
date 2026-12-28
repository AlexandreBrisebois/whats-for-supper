# Spec Delta: background-processing

## MODIFIED Requirements

### Requirement: Execute per-recipe rebuild pipeline with explicit rebuild mode

The system SHALL execute `recipe-rebuild` as a deterministic task DAG that rebuilds a single recipe to Schema.org Recipe v3 (`rebuildMode: "force-rebuild"`) without creating synthetic import-report records.

#### Scenario: Execute full per-recipe rebuild DAG

- **WHEN** `recipe-rebuild` runs for a recipe with `rebuildMode: "force-rebuild"` and `regenerateHero`
- **THEN** it executes `ConvertPdf` (when `source.pdf` exists), `ExtractRecipe` or synthesized text rebuild, `GenerateHero` (only when `hero.webp` is missing or `regenerateHero` is `true`), `SyncRecipe`, `CategorizeIngredients`, `CategorizeRecipe`, `ClassifyRecipeVegetarian`, `RecipeReady`, and `QueueRecipeSearchIndex` in dependency order

#### Scenario: Bypass replay skip without synthetic import reports

- **WHEN** `ExtractRecipe` or `SynthesizeRecipe` executes with `rebuildMode: "force-rebuild"` for a recipe that already has `structured_content`
- **THEN** it performs the requested `"force-rebuild"` publication directly without requiring or creating a `RecipeImportReport` row

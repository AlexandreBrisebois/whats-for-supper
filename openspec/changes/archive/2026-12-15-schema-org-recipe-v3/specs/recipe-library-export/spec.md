# Spec Delta: recipe-library-export

## MODIFIED Requirements

### Requirement: Write a clean disconnected recipe export folder

The `recipes-export` workflow SHALL write a self-contained `schemaVersion: 2` Zero-AI archive under `DATA_ROOT/exports/<exportId>/` containing `manifest.json`, `ingredient-categories.csv`, and `recipes/<recipeId>/` folders for ready, non-deleted recipes only, encapsulating strict Schema.org v3 `recipe.json` (with `HowToDirection` bindings), food-vocabulary links, classifications, `hero.webp`, and `original/*` while omitting soft-deleted/unfinished recipes and household files.

#### Scenario: Ready recipes exported cleanly

- **WHEN** `recipes-export` runs against a household containing ready recipes, soft-deleted recipes, and weekly plans
- **THEN** `DATA_ROOT/exports/<exportId>/recipes/` contains only the ready, non-deleted recipes with their scrubbed `recipe.info`, strict `https://schema.org/Recipe` v3 `recipe.json` (with `HowToDirection` bindings), food-vocabulary/classification facts, and retained media (`hero.webp`, `original/*`)
- **AND** `DATA_ROOT/exports/<exportId>/` contains `manifest.json` (`schemaVersion: 2`) and `ingredient-categories.csv` without household planning or member files

#### Scenario: Live recipe store untouched

- **WHEN** `recipes-export` executes
- **THEN** no files under `DATA_ROOT/recipes/` or root household JSON files are modified or deleted

### Requirement: Hydrate recipes from a disconnected export without ghost members

`recipes-import` SHALL validate `manifest.json` (`schemaVersion: 2`), copy v3 `recipe.json`, scrubbed metadata, `hero.webp`, `original/*`, and `search.index.json` into `DATA_ROOT/recipes/<recipeId>/` per `conflictPolicy`, merge `ingredient-categories.csv`, and upsert ready `recipes` with deterministic UUIDv5 keys and zero AI calls. When `attributedMemberId` is omitted, `AddedBy` SHALL stay `null` with zero ghost members.

#### Scenario: Clean household import without family members

- **WHEN** `recipes-import` runs against a clean database with no family members and `attributedMemberId` omitted
- **THEN** all exported recipes, step bindings, food-vocabulary links, classifications, embeddings, media, and ingredient categories are hydrated as ready with `AddedBy` set to `null`, zero Gemini chat/embedding calls, and zero family members created

#### Scenario: Conflict policy skip preserves existing recipe

- **WHEN** `conflictPolicy` is `"skip"` and a recipe ID already exists in the destination database
- **THEN** `recipes-import` leaves the existing database row and live recipe files unchanged and increments the skipped count

#### Scenario: Missing or invalid manifest fails workflow

- **WHEN** `DATA_ROOT/exports/<exportId>/manifest.json` is absent or has an unsupported `schemaVersion`
- **THEN** `recipes-import` fails before mutating live recipe files or database rows

# Spec Delta

## MODIFIED Requirements

### Requirement: Persist extracted and synthesized recipe content as Schema.org Recipe

Background extraction, guided re-import repair, and description synthesis SHALL persist valid recipe content to `{id}/recipe.json` as a top-level `https://schema.org/Recipe` JSON document without `.publications` staging directories, and SHALL derive structured portion lines and bilingual grocery mappings tolerantly from `recipeIngredient` and optional `supply` entries without failing on casing, preposition, unit-alias, preparation-note, or unquantified-line differences.

#### Scenario: Tolerant portion derivation from Schema.org ingredient and supply differences

- **WHEN** photo, PDF, URL extraction, guided repair, or description synthesis returns valid `https://schema.org/Recipe` JSON whose `recipeIngredient` entries differ from `supply` in capitalization, `of`/`de`/`d'` prepositions, EN/FR unit aliases, or trailing preparation notes (such as `"500 g ground beef"` with `supply.name` `"Ground beef"`, `"30 ml of All-Purpose Flour"`, `"2 c. à soupe d'huile"`, or `"1 onion, diced"`)
- **THEN** the system persists top-level `https://schema.org/Recipe` JSON to `{id}/recipe.json` without creating a `.publications` directory and derives structured portion lines with exact rational quantities, units, shopping names, and bilingual grocery food mappings rather than deferring conversion or dropping mappings

#### Scenario: Unquantified ingredients remain readable without failing synthesis or extraction

- **WHEN** `https://schema.org/Recipe` output includes unquantified directions or prose ingredients (such as `"Salt"`, `"Pepper"`, or `"Juice of 1 lemon"`) alongside quantified ingredients
- **THEN** the unquantified lines are persisted with null numeric amounts and original text intact, quantified sibling lines remain scalable, and the workflow task succeeds

#### Scenario: Description synthesis advances through categorization to ready

- **WHEN** `goto-synthesis` completes synthesis, hero generation, sync, ingredient categorization, and recipe categorization for a described recipe
- **THEN** recipe categorization persists cuisine, meal types, and vegetarian classification without conflicting with finalization, and the readiness step marks the recipe ready and broadcasts `recipe_ready`

### Requirement: Persist classification and rotation metadata to disk during import

When categorization or readiness finalization completes for a recipe with retained metadata on disk, the system SHALL persist `cuisineType`, `mealTypes`, `isVegetarian`, `isDiscoverable`, and `rotationVersion` 1 rotation fields to `recipe.info` without emitting `category` and without writing `isReady` into non-PDF metadata files.

#### Scenario: Categorize and finalize a PDF capture before backup

- **WHEN** a PDF capture finishes categorization and readiness finalization and a restore runs before any management backup
- **THEN** the restored recipe retains its persisted cuisine type, meal types, vegetarian flag, and Supper discoverability

#### Scenario: Categorize and finalize a photo or URL capture before backup

- **WHEN** a photo, URL, or description capture finishes categorization and readiness finalization with `recipe.info` on disk
- **THEN** `recipe.info` contains the persisted `cuisineType`, `mealTypes`, `isVegetarian`, and `rotationVersion` 1 rotation fields without `category`, while `isReady` remains untouched for non-PDF captures

#### Scenario: Share bundle without category triggers categorization

- **WHEN** a recipe share bundle is imported with empty or absent `mealTypes` and no valid legacy `category` fallback
- **THEN** the system queues categorization so classification and rotation metadata are populated on disk and in PostgreSQL

#### Scenario: Legacy share bundle with category populates meal types without triggering redundant categorization

- **WHEN** a legacy recipe share bundle is imported with empty `mealTypes` and a valid legacy `category` (such as `"Dinner"`, mapped to `"Supper"`)
- **THEN** the imported recipe initializes `mealTypes` from the mapped legacy value without storing `category`

### Requirement: Preserve main-course meal slots against condiment side heuristics

Recipe categorization SHALL NOT override a `Supper`, `Lunch`, `Breakfast`, `Brunch`, or `Dessert` primary meal type to `Sides` solely because the title or description contains a condiment or sauce word such as `pesto`, `dressing`, `vinaigrette`, `salsa`, `dip`, or `gravy`.

#### Scenario: Vegetarian or sausage pasta with pesto

- **WHEN** a main-course pasta or salad-meal recipe whose title mentions `pesto`, `dressing`, or `saucisses` is categorized with primary meal slot `Supper`
- **THEN** `mealTypes` retains `Supper` rather than being forced to `Sides`

#### Scenario: Explicit side dish without main course

- **WHEN** a recipe is primarily a standalone side dish, dip, or sauce with no main-course meal slot
- **THEN** categorization includes `Sides` in `mealTypes`

### Requirement: Backfill missing recipe categorization without overwriting descriptions

Triggering the categorization backfill workflow SHALL queue non-destructive categorization for undeleted ready recipes missing `mealTypes`, persist updated classification and rotation metadata to PostgreSQL and `recipe.info`, and leave existing recipe descriptions unchanged.

#### Scenario: Recover ready recipes missing categorization

- **WHEN** the categorization backfill workflow runs while undeleted ready recipes have null or empty `mealTypes`
- **THEN** each matching recipe is categorized, its `recipe.info` and `isDiscoverable` state are reconciled for Supper suitability, and its existing `description` remains unchanged

#### Scenario: Skip already categorized recipes unless forced

- **WHEN** the categorization backfill workflow runs without `force` for recipes with non-empty `mealTypes`
- **THEN** already categorized recipes are skipped without overwriting human or prior classifications

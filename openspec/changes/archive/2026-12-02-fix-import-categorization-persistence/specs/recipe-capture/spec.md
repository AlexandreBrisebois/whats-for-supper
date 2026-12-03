# Spec Delta

## ADDED Requirements

### Requirement: Persist classification and rotation metadata to disk during import

When categorization or readiness finalization completes for a recipe with retained metadata on disk, the system SHALL persist `category`, `cuisineType`, `mealTypes`, `isVegetarian`, `isDiscoverable`, and `rotationVersion` 1 rotation fields to `recipe.info` without writing `isReady` into non-PDF metadata files.

#### Scenario: Categorize and finalize a PDF capture before backup

- **WHEN** a PDF capture finishes categorization and readiness finalization and a restore runs before any management backup
- **THEN** the restored recipe retains its persisted category, cuisine type, meal types, vegetarian flag, and Supper discoverability

#### Scenario: Categorize and finalize a photo or URL capture before backup

- **WHEN** a photo, URL, or description capture finishes categorization and readiness finalization with `recipe.info` on disk
- **THEN** `recipe.info` contains the persisted classification and `rotationVersion` 1 rotation fields while `isReady` remains untouched for non-PDF captures

#### Scenario: Share bundle without category triggers categorization

- **WHEN** a recipe share bundle is imported without a `category` or with empty `mealTypes`
- **THEN** the system queues categorization so classification and rotation metadata are populated on disk and in PostgreSQL

### Requirement: Preserve main-course meal slots against condiment side heuristics

Recipe categorization SHALL NOT override a `Supper`, `Lunch`, `Breakfast`, `Brunch`, or `Dessert` primary meal type to `Sides` solely because the title or description contains a condiment or sauce word such as `pesto`, `dressing`, `vinaigrette`, `salsa`, `dip`, or `gravy`.

#### Scenario: Vegetarian or sausage pasta with pesto

- **WHEN** a main-course pasta or salad-meal recipe whose title mentions `pesto`, `dressing`, or `saucisses` is categorized with primary meal slot `Supper`
- **THEN** its category remains `Supper` rather than being forced to `Sides`

#### Scenario: Explicit side dish without main course

- **WHEN** a recipe is primarily a standalone side dish, dip, or sauce with no main-course meal slot
- **THEN** categorization assigns `Sides`

### Requirement: Backfill missing recipe categorization without overwriting descriptions

Triggering the categorization backfill workflow SHALL queue non-destructive categorization for undeleted ready recipes missing `category` or `mealTypes`, persist updated classification and rotation metadata to PostgreSQL and `recipe.info`, and leave existing recipe descriptions unchanged.

#### Scenario: Recover ready recipes missing categorization

- **WHEN** the categorization backfill workflow runs while undeleted ready recipes have null `category` or null/empty `mealTypes`
- **THEN** each matching recipe is categorized, its `recipe.info` and `isDiscoverable` state are reconciled for Supper suitability, and its existing `description` remains unchanged

#### Scenario: Skip already categorized recipes unless forced

- **WHEN** the categorization backfill workflow runs without `force` for already categorized recipes
- **THEN** already categorized recipes are skipped without overwriting human or prior classifications

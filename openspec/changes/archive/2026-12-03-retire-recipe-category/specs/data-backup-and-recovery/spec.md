# Spec Delta

## MODIFIED Requirements

### Requirement: Merge recipes without replacing unrelated stored state

Restore SHALL add absent recipe IDs or update supported metadata, content, and derived structured portion facts for existing IDs (including soft-deleted rows) from restored `https://schema.org/Recipe` content. Existing deletion markers, attribution, and creation time SHALL remain unchanged. When restoring legacy `recipe.info` or `recipe.json` metadata that carries a retired `category` value without `mealTypes`, restore SHALL populate `mealTypes` from the mapped valid legacy value (mapping `"Dinner"` to `"Supper"`). When updating an existing row from a `rotationVersion` 0 `recipe.info` with all-null classification fields, restore SHALL preserve existing non-null classification and rotation state.

#### Scenario: Existing recipe

- **WHEN** a loaded recipe ID already exists in the database (including with structured portion content) with different notes, name, or recipe content
- **THEN** restore updates notes, name, metadata, and derived structured portion content without adding another recipe or rejecting the update as a conflict

#### Scenario: Soft-deleted existing recipe

- **WHEN** a loaded recipe ID is soft-deleted in the database
- **THEN** restore updates its supported fields and derived structured content while retaining its deletion marker

#### Scenario: Database-only recipe

- **WHEN** a database recipe has no loaded disk record
- **THEN** restore leaves that row in place

#### Scenario: Legacy backup with retired category populates meal types

- **WHEN** a restored recipe has empty or absent `mealTypes` on disk and a valid legacy `category` in `recipe.info` or `recipe.json` (such as `"Dinner"`)
- **THEN** restore populates `mealTypes` with the mapped meal-type value (`["Supper"]`) without storing a retired category field

#### Scenario: Unbacked-up metadata without classification facts

- **WHEN** an existing database recipe already has persisted classification or rotation state and its loaded `recipe.info` has `rotationVersion` 0 with all-null `cuisineType`, `mealTypes`, and `isVegetarian` (and no legacy `category` fallback)
- **THEN** restore preserves the existing database classification, vegetarian flag, and rotation state rather than overwriting them with null or default `Unknown` values

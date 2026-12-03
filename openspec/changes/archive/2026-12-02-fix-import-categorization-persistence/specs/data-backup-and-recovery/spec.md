# Spec Delta

## MODIFIED Requirements

### Requirement: Merge recipes without replacing unrelated stored state

Restore SHALL add absent recipe IDs or update the supported metadata and content fields of existing IDs (including already-structured recipes and IDs hidden by soft deletion), deriving current structured portion facts from restored `https://schema.org/Recipe` or transitional wrapper content so restored recipes are immediately usable without re-importing. Existing deletion markers, attribution and creation time SHALL remain unchanged during that update. When updating an existing database recipe from a `rotationVersion` 0 `recipe.info` whose `category`, `cuisineType`, `mealTypes`, and `isVegetarian` are all null, restore SHALL preserve the existing database row's non-null classification and rotation state.

#### Scenario: Existing recipe

- **WHEN** a loaded recipe ID already exists in the database (including with structured portion content) with different notes, name, or recipe content
- **THEN** restore updates notes, name, metadata, and derived structured portion content without adding another recipe or rejecting the update as a conflict

#### Scenario: Soft-deleted existing recipe

- **WHEN** a loaded recipe ID is soft-deleted in the database
- **THEN** restore updates its supported fields and derived structured content while retaining its deletion marker

#### Scenario: Database-only recipe

- **WHEN** a database recipe has no loaded disk record
- **THEN** restore leaves that row in place

#### Scenario: Unbacked-up metadata without classification facts

- **WHEN** an existing database recipe already has persisted classification or rotation state and its loaded `recipe.info` has `rotationVersion` 0 with all-null `category`, `cuisineType`, `mealTypes`, and `isVegetarian`
- **THEN** restore preserves the existing database classification, vegetarian flag, and rotation state rather than overwriting them with null or default `Unknown` values

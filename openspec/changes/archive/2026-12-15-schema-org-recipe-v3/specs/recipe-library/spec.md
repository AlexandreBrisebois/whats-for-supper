# Spec Delta: recipe-library

## ADDED Requirements

### Requirement: Persist strict Schema.org Recipe v3 JSON-LD on disk

The system SHALL persist each recipe's `recipe.json` on disk as strict `https://schema.org/Recipe` JSON-LD without proprietary extensions or personal household fields, isolating household-only metadata strictly to `recipe.info`.

#### Scenario: Standard Schema.org properties and clean supply separation

- **WHEN** a v3 recipe is written to `data/app/recipes/<id>/recipe.json`
- **THEN** it uses `@context: "https://schema.org/"`, lowercase BCP-47 `inLanguage`, `publisher` (`Organization`) and `isBasedOn`, `HowToTip`/`comment` for card swaps, `tool: HowToTool[]`, and `HowToSupply` with clean grocery `name` separated from `description` and stable kebab-case `identifier`s
- **AND** it omits `languageCode`, `sourceName`, `suggestedPairing`, and household `notes`, placing `additionalProperty` (`PropertyValue[]`) strictly on `QuantitativeValue`

#### Scenario: Structured instruction graph

- **WHEN** instructions are persisted to `recipe.json`
- **THEN** `recipeInstructions` contains `HowToSection[]` -> `HowToStep` (with verbatim `text`, never `supply`, `tool`, `name`, or `additionalProperty`) -> `HowToDirection` (`supply[]`, `tool[]`, `performTime`)

### Requirement: Project deterministic UUIDv5 recipe identities in zero-AI disk sync

Disk-to-database synchronization SHALL derive deterministic RFC 9562 UUIDv5 identifiers from `(recipeId, identifier)` for all structured supplies, tools, sections, steps, directions, and bindings, rebuilding PostgreSQL in zero AI calls.

#### Scenario: Deterministic zero-AI rebuild via disk sync

- **WHEN** `POST /api/management/sync/from-disk` (`task seed`) rebuilds PostgreSQL from `data/app/recipes/<id>/recipe.{json,info}`
- **THEN** it executes zero Gemini chat or embedding calls and projects identical UUIDv5 primary/foreign keys across repeated runs without random `Guid.NewGuid()` churn in `StructuredRecipeVocabularyHistory`

### Requirement: Protect sacred original assets and household history across corpus upgrades

The system SHALL treat every file under `data/app/recipes/*/original/*` as read-only and preserve every `recipe.id` UUID and relational household history across in-place v3 corpus upgrades.

#### Scenario: In-place 282-recipe upgrade preserves originals and relational history

- **WHEN** the 282-recipe corpus (`269` `original/*`-backed captures and `13` `isSynthesized` text-only recipes) is upgraded in-place to v3
- **THEN** `100%` of `original/*` SHA-256 checksums remain byte-identical (`0` modified, `0` deleted, `0` added)
- **AND** `100%` of `recipes.id` UUIDs and relational history (`calendar_events`, `supper_dishes`, `recipe_votes`, `recipe_matches`, `rating`, `notes`, `added_by`, `last_cooked_date`, `finished_dish_index`, `is_discoverable`, and `rotation_*`) remain intact

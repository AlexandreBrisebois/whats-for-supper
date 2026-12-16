## ADDED Requirements

### Requirement: Accept corpus rebuild requests and project live status

The system SHALL accept authenticated operator requests to start a recipe corpus rebuild and SHALL expose live corpus upgrade and failure progress separately from request acceptance.

#### Scenario: Enqueue corpus rebuild with default upgrade options

- **WHEN** an authenticated operator sends `POST /api/management/recipes/rebuild` with `{ "mode": "upgrade" }`
- **THEN** the system persists a `recipe-corpus-rebuild` workflow instance and returns `202 Accepted` with the `taskId` without blocking on per-recipe processing

#### Scenario: Inspect corpus rebuild progress

- **WHEN** an authenticated operator sends `GET /api/management/recipes/rebuild/status`
- **THEN** the system returns `200 OK` with `total`, `v3Count`, `v2Remaining`, `inProgress`, `failed`, and `failedRecipeIds`

### Requirement: Upgrade active v2 recipes in place while preserving edits and history

When `mode` is `"upgrade"`, the system SHALL upgrade active recipes with `content_schema_version < 3` (or all active recipes when `force` is `true`) to Schema.org Recipe v3 without mutating `recipes.id`, household history, `original/*` assets, or protected manual edits.

#### Scenario: Preserve protected user edits and relational history during upgrade

- **WHEN** an active v2 recipe has protected ingredient edits, a manually set `servings` count, or manually edited steps and is upgraded with `mode: "upgrade"`
- **THEN** the upgraded v3 recipe preserves `recipes.id`, household metadata and relational history (`notes`, `rating`, `added_by`, `last_cooked_date`, `finished_dish_index`, `rotation_*`, `calendar_events`, `supper_dishes`, `recipe_votes`, `weekly_household_interest`), protected ingredient lines, manual `servings`, and edited step text

#### Scenario: Retain existing hero artwork unless regeneration is requested

- **WHEN** an active v2 recipe already has `hero.webp` on disk and is upgraded with `regenerateHero: false`
- **THEN** the existing `hero.webp` file is preserved and hero generation is skipped

#### Scenario: Resume idempotently after partial failure

- **WHEN** a prior `mode: "upgrade"` run leaves some recipes at `content_schema_version = 2` and the operator re-triggers `mode: "upgrade"` with `force: false`
- **THEN** already-upgraded `content_schema_version = 3` recipes are skipped and only remaining `v2` or unready recipes are enqueued

### Requirement: Rebuild database state from raw disk artifacts for disaster recovery

When `mode` is `"rebuild"`, the system SHALL discover recipe directories by GUID under the recipe root, ignore non-GUID directories, reconstruct missing database rows from `recipe.info` or `original/*`, and bring all discovered recipes to v3 state.

#### Scenario: Zero-AI fast path for valid v3 disk recipes

- **WHEN** `mode` is `"rebuild"` with `force: false` and a GUID directory contains `recipe.info` and a valid Schema.org v3 `recipe.json`
- **THEN** the system hydrates the database row deterministically without invoking AI extraction or hero regeneration

#### Scenario: Reconstruct stub when recipe.info is missing

- **WHEN** `mode` is `"rebuild"` and a GUID directory contains `original/*` source files (`source.pdf`, `*.jpg`, or `content.html`) without `recipe.info`
- **THEN** the system creates a recipe record using the directory's GUID with `is_synthesized = false`, `is_discoverable = true`, and `image_count` inferred from `original/*.jpg`, then runs full v3 extraction and regenerates missing `hero.webp`

#### Scenario: Upgrade synthesized and empty-source fallback recipes from existing recipe text

- **WHEN** a recipe is marked `is_synthesized = true` or has no usable `original/*` content (such as an empty `content.html`) and has existing `recipe.json` text
- **THEN** the system upgrades the recipe in-place to v3 from its existing `recipe.json` text rather than inventing a new dish from a short description

#### Scenario: Ignore non-GUID directories

- **WHEN** `mode` is `"rebuild"` and the recipe root contains system directories such as `.recovery-generations`
- **THEN** non-GUID directories are skipped without error or database insertion

### Requirement: Optionally synchronize disk artifacts after corpus rebuild completion

When `syncToDisk` is `true`, the system SHALL enqueue `sync-to-disk` after the final coordinator batch finishes so on-disk `recipe.json`, `recipe.info`, and household exports reflect the rebuilt v3 state.

#### Scenario: Trigger post-rebuild disk synchronization

- **WHEN** the final batch of `recipe-corpus-rebuild` completes with `syncToDisk: true`
- **THEN** the coordinator enqueues a `sync-to-disk` workflow instance while leaving `original/*` files untouched

# recipe-library-export Specification

## Purpose

Disconnected, scrubbed recipe library export and import workflows under `DATA_ROOT/exports/<exportId>/` with explicit embedding reuse or recomputation controls.

## Requirements

### Requirement: Accept disconnected recipe export requests as background work

An authenticated `POST /api/management/recipes/export` request SHALL enqueue a `recipes-export` background workflow and return HTTP 202 with `message` (`"Recipe export task enqueued."`), `taskId`, and the allocated `exportId`. The request body MAY specify `includeEmbeddings` (default `true`) and `includeNotes` (default `false`). Invalid request payloads SHALL return HTTP 400.

#### Scenario: Default export acceptance

- **WHEN** an authenticated caller sends `POST /api/management/recipes/export` with an empty or default JSON body
- **THEN** the API returns HTTP 202 with `taskId`, an `exportId`, and enqueues `recipes-export` with `includeEmbeddings: true` and `includeNotes: false`

#### Scenario: Export requesting embeddings dropped

- **WHEN** an authenticated caller sends `POST /api/management/recipes/export` with `{"includeEmbeddings": false}`
- **THEN** the API returns HTTP 202 and passes `includeEmbeddings: false` to `recipes-export`

#### Scenario: Malformed export request

- **WHEN** an authenticated caller sends invalid JSON or unsupported parameter types to `POST /api/management/recipes/export`
- **THEN** the API returns HTTP 400 without enqueueing a workflow

### Requirement: Write a clean disconnected recipe export folder

The `recipes-export` workflow SHALL write a self-contained `schemaVersion: 2` Zero-AI archive under `DATA_ROOT/exports/<exportId>/` containing `manifest.json`, `ingredient-categories.csv`, and `recipes/<recipeId>/` folders for ready, non-deleted recipes only, encapsulating strict Schema.org v3 `recipe.json` (with `HowToDirection` bindings), food-vocabulary links, classifications, `hero.webp`, and `original/*` while omitting soft-deleted/unfinished recipes and household files.

#### Scenario: Ready recipes exported cleanly

- **WHEN** `recipes-export` runs against a household containing ready recipes, soft-deleted recipes, and weekly plans
- **THEN** `DATA_ROOT/exports/<exportId>/recipes/` contains only the ready, non-deleted recipes with their scrubbed `recipe.info`, strict `https://schema.org/Recipe` v3 `recipe.json` (with `HowToDirection` bindings), food-vocabulary/classification facts, and retained media (`hero.webp`, `original/*`)
- **AND** `DATA_ROOT/exports/<exportId>/` contains `manifest.json` (`schemaVersion: 2`) and `ingredient-categories.csv` without household planning or member files

#### Scenario: Live recipe store untouched

- **WHEN** `recipes-export` executes
- **THEN** no files under `DATA_ROOT/recipes/` or root household JSON files are modified or deleted

### Requirement: Scrub household-specific recipe metadata on export

Each exported `recipe.info` SHALL set `addedBy` to `null`, `rating` to `Unknown` (`0`), `lastCookedDate` to `null`, `deletedAt` to `null`, `cookedSuppressed` to `false`, and `rotationHumanOff` to `false` (resetting `rotationSource` from `Human` to `Unknown`). When `includeNotes` is `false`, `notes` SHALL be set to `null`. Classification facts (`cuisineType`, `mealTypes`, `focuses`, `isVegetarian`, `supperSuitable`, `totalTime`) SHALL be preserved.

#### Scenario: Personal metadata scrubbed by default

- **WHEN** a ready recipe with `addedBy`, rating, notes, `lastCookedDate`, and `rotationHumanOff: true` is exported with default options
- **THEN** the exported `recipe.info` clears `addedBy`, `rating`, `notes`, `lastCookedDate`, and human rotation overrides while preserving `cuisineType`, `mealTypes`, `focuses`, `isVegetarian`, and `totalTime`

#### Scenario: Notes preserved when explicitly requested

- **WHEN** `recipes-export` runs with `includeNotes: true`
- **THEN** the exported `recipe.info` retains the recipe's `notes` value while still scrubbing `addedBy`, `rating`, `lastCookedDate`, and rotation overrides

### Requirement: Control search embedding sidecars on export

When `includeEmbeddings` is `true`, `recipes-export` SHALL write `search.index.json` alongside each exported recipe that has a ready search document, including `focuses` in `searchMetadata` (from persisted `recipe.focuses` or deterministic fallback) and using scrubbed facts to qualify embedding reuse. When `includeEmbeddings` is `false`, `recipes-export` SHALL omit all `search.index.json` files and record `includeEmbeddings: false` in `manifest.json`.

#### Scenario: Embeddings included for unchanged fingerprint

- **WHEN** `includeEmbeddings` is `true` and an exported recipe has a ready embedding matching its scrubbed recipe facts
- **THEN** the exported `search.index.json` includes `searchMetadata.focuses`, records `embeddingStatus: "ready"`, and includes the embedding vector

#### Scenario: Embeddings dropped on request

- **WHEN** `includeEmbeddings` is `false`
- **THEN** no `search.index.json` file is written inside `DATA_ROOT/exports/<exportId>/recipes/` and `manifest.json` records `includeEmbeddings: false`

### Requirement: Accept disconnected recipe import requests as background work

An authenticated `POST /api/management/recipes/import` request SHALL validate `exportId` as a single path segment (rejecting path traversal or empty values with HTTP 400), enforce demo-mode management restrictions, enqueue `recipes-import`, and return HTTP 202 with `message` (`"Recipe import task enqueued."`) and `taskId`. The request MAY specify `attributedMemberId`, `recomputeEmbeddings` (default `false`), and `conflictPolicy` (`"skip"` default or `"overwrite"`).

#### Scenario: Valid import acceptance

- **WHEN** an authenticated caller sends `POST /api/management/recipes/import` with `{"exportId": "2026-12-05-cookbook"}`
- **THEN** the API returns HTTP 202 with `taskId` and enqueues `recipes-import`

#### Scenario: Path traversal rejected

- **WHEN** an authenticated caller sends `exportId` containing `/`, `\`, or `..`
- **THEN** the API returns HTTP 400 without enqueueing a workflow

#### Scenario: Demo mode blocks import

- **WHEN** Demo Mode is enabled and a caller invokes `POST /api/management/recipes/import`
- **THEN** the API rejects the request with the standard demo management restriction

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

### Requirement: Reuse compatible embeddings or trigger recomputation on import

During `recipes-import`, the workflow SHALL hydrate `recipe.focuses` from `recipe.info` and populate `search_metadata.focuses` with zero AI calls (using deterministic fallback when absent). When `recomputeEmbeddings` is `false` and `search.index.json` matches `schemaVersion`, `EMBEDDING_MODEL_ID`, and `sourceFingerprint`, embeddings SHALL be rehydrated as `ready`; otherwise they SHALL be marked `pending` and `search-reconciliation` enqueued once.

#### Scenario: Zero-AI import with compatible embeddings

- **WHEN** `recipes-import` imports an export created with `includeEmbeddings: true`, `recomputeEmbeddings` is `false`, and `EMBEDDING_MODEL_ID` matches
- **THEN** imported recipes with unchanged fingerprints hydrate `recipe.focuses` from `recipe.info`, populate `search_metadata.focuses`, and mark `index_status: "ready"` and `embedding_status: "ready"` without enqueueing `search-reconciliation`

#### Scenario: Reimport with overwrite updates focus index from an older or AI-classified export

- **WHEN** `recipes-import` runs with `conflictPolicy: "overwrite"` using either an AI-classified export containing `recipe.info.focuses` or an older export lacking `focuses`
- **THEN** overwritten recipes have `recipe.focuses` hydrated (when exported) and `recipe_search_documents.search_metadata.focuses` updated as `index_status: "ready"` with zero AI calls so non-AI Focus filters immediately return accurate results

#### Scenario: Recompute embeddings on clean household import

- **WHEN** `recipes-import` imports an export created with `includeEmbeddings: false` (or with `recomputeEmbeddings: true`)
- **THEN** imported recipes still hydrate `recipe.focuses` and `search_metadata.focuses` immediately, are marked `embedding_status: "pending"`, and `recipes-import` enqueues a single `search-reconciliation` workflow so the destination household computes fresh embeddings

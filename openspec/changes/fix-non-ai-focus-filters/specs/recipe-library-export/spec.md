## MODIFIED Requirements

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

## MODIFIED Requirements

### Requirement: Repair derived search state in bounded batches

Search reconciliation SHALL scan up to 50 ready active recipes in ID order after an optional cursor. For missing, stale, pending, failed, or metadata-divergent state (or all ready recipes when `force` is true), it SHALL persist Phase-1 lexical `ready` content and refreshed `search_metadata` immediately and enqueue Phase-2 AI batch embeddings only when needed and no equivalent work is active, chaining another batch when 50 recipes are scanned.

#### Scenario: Missing search state

- **WHEN** a ready active recipe has no search document and no equivalent active batch or index job
- **THEN** reconciliation persists lexical `index_status = "ready"` with `embedding_status = "pending"` immediately and enqueues its `(recipeId, sourceFingerprint, documentText)` for batched Phase-2 embedding

#### Scenario: Stale search metadata with unchanged fingerprint

- **WHEN** a ready active recipe has `index_status = "ready"` and a matching `source_fingerprint` and ready embedding, but its stored `search_metadata` lacks current `focuses`
- **THEN** reconciliation updates `search_metadata` in place while preserving `embedding_status = "ready"` and without enqueueing Phase-2 embedding work

#### Scenario: Forced full-index rebuild

- **WHEN** reconciliation runs with `force` enabled for ready active recipes
- **THEN** each scanned recipe has its lexical document refreshed immediately without disrupting keyword search and its Phase-2 embedding enqueued into the `embeddings` batch queue

#### Scenario: Equivalent work active

- **WHEN** a Pending, Processing, or open batch embedding job already represents the same recipe and fingerprint
- **THEN** reconciliation does not enqueue a duplicate embedding item in that invocation

#### Scenario: Full batch

- **WHEN** the scan returns 50 recipes
- **THEN** reconciliation requests another batch after the last scanned ID

### Requirement: Acknowledge background backfill dispatch separately

An authenticated `POST /api/management/search/reindex` (optionally `{ force?: boolean }`) SHALL return HTTP 202 with `{ message, queued }` and no `taskId`, deduplicating concurrent runs when `search-reconciliation` is already `Pending` or `Processing`.

#### Scenario: Concurrent backfill request deduplicated while reconciliation is active

- **WHEN** `POST /api/management/search/reindex` is called while a `search-reconciliation` workflow is already `Pending` or `Processing`
- **THEN** no duplicate `search-reconciliation` workflow is enqueued and the endpoint returns HTTP 202 with `queued: false` and message “Search index backfill is already running in the background.”

#### Scenario: Background launch failure

- **WHEN** reconciliation acceptance throws inside the background attempt
- **THEN** the failure is logged independently of the already returned HTTP acceptance

### Requirement: Inspect search index health and trigger reindex in Settings

`/profile/settings` SHALL display a `Search index` card strictly below `Usual portions` and `Capture speed` showing searchable and enriched counts, a 1-tap `Index missing recipes` action (`force: false` only), and a disabled in-progress state with polling whenever `activeIndexingJobs > 0`.

#### Scenario: Settings displays search health and triggers missing-only backfill

- **WHEN** a household member views `/profile/settings` and activates `Index missing recipes`
- **THEN** `Search index` sits strictly below `Usual portions` and `Capture speed`, sends `POST /api/management/search/reindex` (`force: false`), and updates counts without blocking existing keyword search

#### Scenario: Active background indexing disables re-triggering and survives reloads

- **WHEN** `GET /api/management/search-status` reports `activeIndexingJobs > 0` (including on initial load or after a page reload)
- **THEN** the `Search index` card disables the refresh button, shows the in-progress label and status notice, and polls `GET /api/management/search-status` until `activeIndexingJobs` reaches `0`

#### Scenario: Settings search reindex failure surfaces inline alert

- **WHEN** `POST /api/management/search/reindex` rejects in Settings
- **THEN** the `Search index` card keeps actions enabled and displays an inline `role="alert"` error message

## ADDED Requirements

### Requirement: Expose AI batch queue and focus backlog visibility in search status

`GET /api/management/search-status` SHALL include `recipesMissingFocuses` (count of ready, undeleted recipes whose persisted `focuses` is `null`) and `openBatchJobs` (counts of open `ai_batch_jobs` items grouped by `embeddings`, `focusClassification`, and `heroImage`).

#### Scenario: Open batch items and missing focuses reported

- **WHEN** ready recipes have `focuses = null` and `ai_batch_jobs` has open items for `embeddings`, `focus_classification`, and `hero_image`
- **THEN** `GET /api/management/search-status` returns matching `recipesMissingFocuses` and `openBatchJobs` counts while keeping existing top-level fields intact

#### Scenario: No open batch items or missing focuses

- **WHEN** every ready recipe has persisted `focuses` and no open `ai_batch_jobs` items exist
- **THEN** `GET /api/management/search-status` returns `recipesMissingFocuses: 0` and zero for each `openBatchJobs` field

### Requirement: Provide unified recipe domain enrichment for corpus and single recipes

`POST /api/management/recipes/enrich` SHALL accept optional `recipeId`, `scopes` (defaulting to `["categorize", "focuses", "hero"]`), and `force` (default `false`), queueing only requested domain enrichment work without duplicating vegetarian classification. `POST /api/settings/ai-status/fill-unfinished` SHALL delegate to this enrichment service.

#### Scenario: Corpus enrich queues missing domain facts once per scope

- **WHEN** `POST /api/management/recipes/enrich` is called without `recipeId`
- **THEN** recipes missing `cuisineType`, `mealTypes`, or `isVegetarian` trigger `categorize-recipe` once (with no separate `classify-recipe-vegetarian` trigger), recipes missing `focuses` enqueue `focus_classification` AI batch items, and recipes with `heroSource == "none"` trigger `recipe-hero-regeneration`

#### Scenario: Single-recipe enrich targets only the specified recipe

- **WHEN** `POST /api/management/recipes/enrich` supplies `recipeId` and `scopes: ["focuses"]`
- **THEN** only that recipe is queued for `focus_classification` batching and no other recipes or scopes are triggered

#### Scenario: Settings fill-unfinished delegates to unified enrichment

- **WHEN** `POST /api/settings/ai-status/fill-unfinished` is called
- **THEN** it delegates to the unified enrichment service and returns HTTP 202 with `queuedCount`

#### Scenario: Invalid enrich scope or unknown recipe rejected

- **WHEN** `POST /api/management/recipes/enrich` supplies an unknown scope or a `recipeId` that does not exist
- **THEN** the API returns HTTP 400 (unknown scope) or HTTP 404 (missing recipe) without enqueueing any work

#### Scenario: Demo Mode or inactive AI skips enrichment enqueueing

- **WHEN** `POST /api/management/recipes/enrich` is called while Demo Mode is enabled or AI is inactive
- **THEN** no AI jobs or batch items are enqueued

### Requirement: Refresh search metadata in place after recipe categorization

When recipe categorization persists updated `cuisineType`, `mealTypes`, `isVegetarian`, or `focuses`, it SHALL refresh `recipe_search_documents.search_metadata` in place when a search document exists, without changing `source_fingerprint` or invalidating `embedding_status = "ready"`.

#### Scenario: Categorization updates search metadata without re-embedding

- **WHEN** categorization updates a ready recipe that already has a search document with `embedding_status = "ready"`
- **THEN** `search_metadata` reflects the newly persisted `cuisineType`, `mealTypes`, `isVegetarian`, and `focuses` while `index_status` and `embedding_status` remain `"ready"`

### Requirement: Retire redundant vegetarian and categorization backfill workflows

The system SHALL NOT expose `vegetarian-classification-backfill` or `recipe-categorization-backfill` as active backfill workflows, and `recipe-rebuild` SHALL NOT invoke `classify_vegetarian` immediately after `categorize_recipe`.

#### Scenario: Corpus rebuild runs categorization once per recipe

- **WHEN** `recipe-rebuild` executes for a recipe
- **THEN** it executes `categorize_recipe` (which populates `cuisineType`, `mealTypes`, `isVegetarian`, and `focuses`) and proceeds to `recipe_ready` without invoking a separate `classify_vegetarian` step

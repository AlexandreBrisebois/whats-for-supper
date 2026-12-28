# Search indexing Specification

## Purpose

Produce and repair published recipe search documents and materialized filter and affinity state, preserving lexical availability, embedding compatibility and superseding-content guards independently of search requests.

## Relocation provenance (non-normative)

These requirements were relocated unchanged from their original capability owners. All applicable BSL/U/A qualifications, partial-success boundaries and deferred runtime/API/browser/database/model evidence transfer with them. Relocation establishes no new behavioral guarantee.

- [recipe-search evidence record](https://github.com/AlexandreBrisebois/whats-for-supper/blob/46234524072c1df2ca7f67b40d592559770bd440/docs/openspec-baseline/recipe-search.md)
- [data-backup-and-recovery evidence record](https://github.com/AlexandreBrisebois/whats-for-supper/blob/46234524072c1df2ca7f67b40d592559770bd440/docs/openspec-baseline/data-backup-and-recovery.md) and [preserved qualification text](../data-backup-and-recovery/spec.md#evidence-and-qualifications-non-normative)

## Capability dependencies (non-normative)

Preserved references to the former combined owners resolve through these current capability links. Each requirement retains its original normative text.

- [Choose browse only without usable search content](../recipe-search/spec.md#requirement-choose-browse-only-without-usable-search-content)
- [Mark search-derived recipe state pending with supported updates](../recipe-editing/spec.md#requirement-mark-search-derived-recipe-state-pending-with-supported-updates)
- [Export ready search documents as sidecars](../data-backup-and-recovery/spec.md#requirement-export-ready-search-documents-as-sidecars)
- [Rebuild lexical search content during compatible restore](../data-backup-and-recovery/spec.md#requirement-rebuild-lexical-search-content-during-compatible-restore)
- [Compose maintenance without waiting for launched child completion](../scheduled-maintenance/spec.md#requirement-compose-maintenance-without-waiting-for-launched-child-completion)
- [Finalize only overdue planned or locked recipe assignments](../planning-lifecycle/spec.md#requirement-finalize-only-overdue-planned-or-locked-recipe-assignments)

## Requirements

### Requirement: Materialize affinity from eligible stored recipes

Filter materialization SHALL use ready, undeleted recipes with nonblank Cuisine. Each selected recipe's affinity SHALL be likes minus dislikes plus its Cooked calendar-event count; last-cooked date SHALL be the latest such event date, or null.

#### Scenario: Ineligible recipe facts

- **WHEN** materialization encounters unready, deleted or absent-cuisine recipes
- **THEN** those recipes do not contribute materialized facts or cuisine vocabulary

#### Scenario: Stored cooking evidence

- **WHEN** a selected recipe has two likes, one dislike and two Cooked events
- **THEN** its affinity is three and its last-cooked date is the later Cooked event date

### Requirement: Materialize deterministic cuisine choices

Materialization SHALL produce ordinal-distinct, ordinal-sorted full cuisines and at most six promoted cuisines. For equal promotion scores and summed affinity, cuisine ordinal order SHALL determine promotion order. The calendar reference and recency-window policy are withheld pending WFS-BL-005; current source behavior is recorded non-normatively in design.md.

#### Scenario: Stable materialization inputs

- **WHEN** materialization is repeated with identical stored evidence and injected clock value
- **THEN** it produces equivalent cuisine choices

#### Scenario: Equal cuisine scores

- **WHEN** cuisine scores and summed affinity tie
- **THEN** ordinal cuisine order determines promotion order

### Requirement: Persist filter snapshot and facts as one materialization

When database saves and commit succeed, materialization SHALL replace prior affinity facts and persist the singleton full/promoted cuisine snapshot with its generation time through one transaction. Search requests SHALL consume stored state rather than invoking this producer. This documents the persistence boundary, not runtime-qualified rollback or crash recovery.

#### Scenario: Repeated successful generation

- **WHEN** materialization succeeds again with unchanged inputs and clock
- **THEN** the stored facts and cuisine choices remain equivalent and there is one current snapshot

#### Scenario: Cancellation before generation completes

- **WHEN** cancellation stops materialization before its writes
- **THEN** it does not replace the previously stored snapshot

### Requirement: Initialize filters after overdue finalization

Startup initialization SHALL invoke overdue-meal finalization before materialization. Its hosted boundary SHALL log an initialization exception. A later startup SHALL be able to invoke initialization again; no current-process retry loop or freshness deadline is established. Scheduled Dreaming dependencies remain owned by data-backup-and-recovery.

#### Scenario: Startup initializes cooking facts

- **WHEN** startup initialization successfully finalizes an overdue planned recipe and materializes filters
- **THEN** the resulting facts include the newly Cooked event

#### Scenario: Initialization fails

- **WHEN** startup initialization throws
- **THEN** the hosted boundary logs the failure without establishing successful new materialization

### Requirement: Skip obsolete or contentless search index work

Index work SHALL return without publishing when the recipe is absent/deleted, a supplied nonempty fingerprint differs from current content, canonical text is empty, or the search document is absent at publication. Such returns SHALL NOT establish that an index was created.

#### Scenario: Stale fingerprint

- **WHEN** the requested fingerprint differs from current recipe content
- **THEN** the work leaves the search document unchanged

#### Scenario: Pending PDF has no text

- **WHEN** a retained PDF recipe has no extracted canonical text
- **THEN** indexing leaves its pending search document unpublished

### Requirement: Publish lexical content before optional embedding work

Indexing eligible content SHALL persist canonical text, metadata, schema version, source fingerprint, lexical ready status and indexing time before generating an embedding. With no embedding provider it SHALL leave embedding status pending while preserving published lexical content.

#### Scenario: Provider unavailable

- **WHEN** lexical publication succeeds and no embedding provider is supplied
- **THEN** the document remains lexical-ready with embedding pending

#### Scenario: Embedding succeeds

- **WHEN** the provider returns a nonempty vector and the stored source fingerprint still matches
- **THEN** indexing persists the vector with its model, matching embedding fingerprint and ready embedding status

### Requirement: Protect superseding search content during embedding publication

Before persisting an embedding result, indexing SHALL reload the search document and compare its source fingerprint to the indexed content. A different fingerprint SHALL prevent the older embedding from being published.

#### Scenario: Newer content arrives during provider work

- **WHEN** the reloaded document has a different source fingerprint
- **THEN** the old embedding result is not saved over that document

### Requirement: Retain lexical content when embedding work fails

An embedding exception or empty vector SHALL enter the indexing failure path. When the stored fingerprint still matches and failure persistence succeeds, embedding status SHALL become failed while lexical content remains ready. The exception SHALL propagate to shared workflow handling; successful retry is not guaranteed.

#### Scenario: Provider exception

- **WHEN** embedding generation throws after lexical publication
- **THEN** matching content remains lexical-ready, embedding status is marked failed and the exception propagates

#### Scenario: Empty provider result

- **WHEN** the provider returns an empty vector for nonempty content
- **THEN** indexing rejects that result through the failure path without publishing an empty embedding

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

### Requirement: Reindex a single recipe in context

The `RecipeDetailSheet` `•••` overflow menu SHALL include `Reindex` (`POST /api/recipes/{id}/reindex`), queueing `index-recipe-search` for that single ready recipe using its current source fingerprint without modifying other recipes or unsaved edits.

#### Scenario: Reindex one recipe from RecipeDetailSheet

- **WHEN** a person opens `•••` in `RecipeDetailSheet` and activates `Reindex`
- **THEN** `POST /api/recipes/{id}/reindex` returns 202, queues `index-recipe-search` for that recipe alone, and displays quiet inline confirmation (or `role="alert"` on rejection)

### Requirement: Apply batched search embeddings with fingerprint superseding protection

Bulk embedding batch results SHALL persist 1536-dimension vectors, update search sidecar metadata, and emit `recipe_enriched` (or `recipe_enrichment_failed` on terminal item error) ONLY when the reloaded `source_fingerprint` still matches. Single-recipe `POST /api/recipes/{id}/reindex`, `fast` capture indexing, and live search query embeddings SHALL remain synchronous, and Demo Mode SHALL stay lexical-only with zero batch embedding calls.

#### Scenario: Stale batch embedding is discarded when recipe changed

- **WHEN** a batched embedding vector returns for a recipe whose stored `source_fingerprint` changed after enqueue
- **THEN** the stale vector is discarded without overwriting the newer search document

#### Scenario: Single-recipe reindex and live search stay synchronous

- **WHEN** a member triggers `POST /api/recipes/{id}/reindex`, saves a `fast` capture, or submits a live search query
- **THEN** embedding generation runs synchronously rather than waiting in the overnight batch queue

#### Scenario: Demo Mode skips batch embedding submission

- **WHEN** `SearchReconciliationWorkflow` runs while Demo Mode is active
- **THEN** Phase-1 lexical search documents are persisted and zero remote batch embedding jobs are submitted

### Requirement: Short-circuit embedding generation when AI is unconfigured or paused

When `aiStatus` is not `active`, `SearchIndexWorkflow` and `SearchReconciliationWorkflow` SHALL complete lexical indexing immediately without calling `IEmbeddingProvider` or `GeminiBatchClient`, and `CaptureActivityReader` SHALL NOT emit `enrichment_paused` activity items.

#### Scenario: Editing a recipe in a No-AI or Paused household

- **WHEN** a member edits a recipe while `aiStatus` is `unconfigured` or `paused`
- **THEN** the lexical search document updates immediately with zero `enrichment_paused` warnings on Home

### Requirement: Hide Settings search refresh CTA when no actionable indexing work remains

In `SearchIndexSection`, the actionable missing count SHALL be `totalReadyRecipes - enrichedRecipes` when `aiStatus` is `active`, and `totalReadyRecipes - searchableRecipes` (`notIndexed`) when `aiStatus` is `unconfigured` or `paused`. The refresh CTA SHALL be hidden whenever that actionable count is `0`.

#### Scenario: All recipes are keyword-searchable while AI is unconfigured or paused

- **WHEN** `aiStatus` is `unconfigured` or `paused` and `searchableRecipes` equals `totalReadyRecipes`
- **THEN** `SearchIndexSection` renders the counts and breakdown without the refresh CTA button

#### Scenario: All recipes are smart-search enriched while AI is active

- **WHEN** `aiStatus` is `active` and `enrichedRecipes` equals `totalReadyRecipes`
- **THEN** `SearchIndexSection` hides the refresh CTA button

### Requirement: Populate bilingual focus tags in search metadata outside the fingerprint

Search indexing SHALL populate `search_metadata.focuses` with canonical built-in focus tags (`beef`, `poultry`, `pork`, `fish`, `pasta`), preferring persisted AI-classified `recipe.focuses` when present and otherwise using a deterministic English/French classifier with condiment/stock exclusions and an `isVegetarian` guard. Focus tags SHALL be excluded from `source_fingerprint` so existing embeddings remain valid.

#### Scenario: Persisted AI-classified focus tags take precedence

- **WHEN** a recipe has persisted `focuses` set to `["fish"]` (or `[]` when classified as having no built-in focus)
- **THEN** search indexing writes that exact normalized array to `search_metadata.focuses` without overriding it with keyword heuristics

#### Scenario: Deterministic EN and FR fallback when AI focus tags are absent

- **WHEN** a recipe has `focuses` unset (`null`) and is titled "Baked Lemon Salmon", "Saumon au four", or "Pâtes au poisson"
- **THEN** `search_metadata.focuses` includes `"fish"` (and `"pasta"` for "Pâtes au poisson") with zero AI calls

#### Scenario: Poultry recipe using fish sauce is not tagged as fish by fallback

- **WHEN** a poultry recipe with unset `focuses` includes `fish sauce`, `sauce de poisson`, `oyster sauce`, or `worcestershire`
- **THEN** `search_metadata.focuses` includes `"poultry"` and excludes `"fish"`

#### Scenario: Vegetarian recipe is not tagged with meat or fish focuses

- **WHEN** a recipe has `isVegetarian` set to `true`
- **THEN** `search_metadata.focuses` excludes `"beef"`, `"poultry"`, `"pork"`, and `"fish"`

#### Scenario: Focus tags do not alter the source fingerprint

- **WHEN** a recipe's `source_fingerprint` is computed with `focuses` populated in `search_metadata`
- **THEN** `source_fingerprint` equals the fingerprint computed from its canonical `document_text`, schema version, and non-focus metadata alone

### Requirement: Batch-classify missing focus tags through the AI batch layer

When AI is active and Demo Mode is disabled, search indexing and reconciliation SHALL enqueue recipes whose persisted `focuses` is `null` (and that have no open focus-classification batch item) into the AI batch queue under `focus_classification`. When a batch item succeeds, the handler SHALL persist normalized `recipe.focuses`, sync `recipe.info`, and refresh `search_metadata.focuses` without invalidating compatible embeddings.

#### Scenario: Active AI enqueues missing focus classification in batch

- **WHEN** reconciliation scans a ready recipe with `focuses = null` while AI is active and no open `focus_classification` batch item exists
- **THEN** reconciliation updates `search_metadata` immediately with the deterministic fallback and enqueues one `focus_classification` AI batch item

#### Scenario: AI batch result updates persisted focuses and search metadata

- **WHEN** a `focus_classification` AI batch item completes for a recipe (for example, classifying "Bouillabaisse" as `["fish"]` or "Chicken Pad Thai" with fish sauce as `["poultry"]`)
- **THEN** the recipe's persisted `focuses`, `recipe.info`, and `recipe_search_documents.search_metadata.focuses` are updated while preserving `embedding_status = "ready"`

#### Scenario: Inactive AI performs zero AI batch enqueues

- **WHEN** AI is unconfigured, paused, or Demo Mode is enabled
- **THEN** reconciliation populates `search_metadata.focuses` using persisted `focuses` or deterministic fallback and enqueues zero `focus_classification` AI batch items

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

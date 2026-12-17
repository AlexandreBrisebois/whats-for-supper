# Spec Delta

## MODIFIED Requirements

### Requirement: Repair derived search state in bounded batches

Search reconciliation SHALL scan up to 50 ready active recipes in ID order after an optional cursor. For missing, stale, pending, or failed state (or all ready recipes when `force` is true), it SHALL persist Phase-1 lexical `ready` content immediately and enqueue Phase-2 embeddings into the AI batch queue (`60s` coalescing) unless equivalent work is active, chaining another batch when 50 recipes are scanned.

#### Scenario: Missing search state

- **WHEN** a ready active recipe has no search document and no equivalent active batch or index job
- **THEN** reconciliation persists lexical `index_status = "ready"` with `embedding_status = "pending"` immediately and enqueues its `(recipeId, sourceFingerprint, documentText)` for batched Phase-2 embedding

#### Scenario: Forced full-index rebuild

- **WHEN** reconciliation runs with `force` enabled for ready active recipes
- **THEN** each scanned recipe has its lexical document refreshed immediately without disrupting keyword search and its Phase-2 embedding enqueued into the `embeddings` batch queue

#### Scenario: Equivalent work active

- **WHEN** a Pending, Processing, or open batch embedding job already represents the same recipe and fingerprint
- **THEN** reconciliation does not enqueue a duplicate embedding item in that invocation

#### Scenario: Full batch

- **WHEN** the scan returns 50 recipes
- **THEN** reconciliation requests another batch after the last scanned ID

### Requirement: Inspect search index health and trigger reindex in Settings

`/profile/settings` SHALL display a `Search index` card strictly below `Usual portions` and `Capture speed` showing searchable and enriched counts with plain wrapped breakdown text, a 1-tap `Index missing recipes` action, and a `Rebuild full search index` action guarded by an inline `Cancel` / `Rebuild all` confirmation.

#### Scenario: Settings displays search health and triggers missing or full rebuild

- **WHEN** a household member views `/profile/settings` and activates `Index missing recipes` or confirms `Rebuild all` (`Cancel` / `Rebuild all`, never `window.confirm`)
- **THEN** `Search index` sits strictly below `Usual portions` and `Capture speed`, sends `POST /api/management/backfill-search` (`force: false` or `force: true`), and updates counts without blocking existing keyword search

#### Scenario: Settings search reindex failure surfaces inline alert

- **WHEN** `POST /api/management/backfill-search` rejects in Settings
- **THEN** the `Search index` card keeps actions enabled and displays an inline `role="alert"` error message

## ADDED Requirements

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

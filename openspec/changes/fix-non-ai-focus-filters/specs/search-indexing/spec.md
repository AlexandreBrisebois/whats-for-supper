## ADDED Requirements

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

## MODIFIED Requirements

### Requirement: Repair derived search state in bounded batches

Search reconciliation SHALL scan up to 50 ready active recipes in ID order after an optional cursor. For missing, stale, pending, failed, or metadata-divergent state (or all ready recipes when `force` is true), it SHALL persist Phase-1 lexical `ready` content and refreshed `search_metadata` immediately and enqueue Phase-2 AI batch embeddings or focus classification only when needed and no equivalent work is active, chaining another batch when 50 recipes are scanned.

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

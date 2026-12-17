# Spec Delta

## MODIFIED Requirements

### Requirement: Serve household capture activity feed

The system SHALL provide `GET /api/captures/activity` returning active, lexical-indexed-enriching, enrichment-paused, queued-overnight-batch (`queued_batch`), and failed capture workflows across `recipe-import`, `url-import`, and `goto-synthesis` for the household so Home and the Capture Activity Sheet survive reloads and sync across devices. Each item SHALL expose `batchSubstate` (`collecting`, `submitted`, or null), `canProcessNow`, and `imageCount`.

#### Scenario: Reload or secondary household device hydrates activity

- **WHEN** one household device submits captures and another device or refreshed browser tab loads `/home`
- **THEN** `GET /api/captures/activity` returns the current active, indexing, enriching, enrichment-paused, queued_batch, and failed items so Home displays the accurate Capture Activity Bar without relying on tab-local memory

#### Scenario: Queued batch item exposes collecting or submitted substate and original photo count

- **WHEN** a deferred photo capture waits in a collecting or submitted batch job while `isReady` is false
- **THEN** `GET /api/captures/activity` returns `stage: "queued_batch"`, `batchSubstate: "collecting"` or `"submitted"`, `canProcessNow: true`, and `imageCount > 0`

### Requirement: Select unnamed stored recipes for bulk import requests

POST `/api/recipes/imports/bulk` SHALL select nondeleted recipes whose name is null and request a recipe-import workflow with `economy` execution tier for each selected identity. A nonnull name, including an empty name, SHALL exclude a recipe. Selection SHALL NOT require a saved issue, failed task or eligible contextual feedback. Shared household authentication SHALL retain household-identity ownership.

#### Scenario: Select unnamed recipes

- **WHEN** bulk import is requested with two nondeleted recipes whose names are null and orchestration succeeds
- **THEN** one economy-tier recipe-import request is made for each selected recipe with its recipe identity

#### Scenario: Exclude named or deleted records

- **WHEN** stored recipes have nonnull names or have been soft-deleted
- **THEN** those recipes are excluded from bulk selection

#### Scenario: An unnamed recipe already has work

- **WHEN** an unnamed nondeleted recipe has an existing workflow and bulk import is requested again
- **THEN** that existing workflow does not exclude it from another import request

## ADDED Requirements

### Requirement: Display queued overnight batch group in Capture Activity Sheet

When `queued_batch` items exist, `CaptureActivitySheet` SHALL render a calm `Queued overnight (N)` group showing each item's `48 × 48 CSS px` `original/0` thumbnail (when `imageCount > 0`), honest substatus (`Waiting for next batch` or `Sent for background processing · Up to 24h`), a full-width `>= 48 CSS px` `Process now (~2 min)` action, and a group-level `Start overnight run (up to 24h)` action whenever any item is `collecting`.

#### Scenario: Sheet shows collecting and submitted queued captures with thumbnails

- **WHEN** a household member opens `CaptureActivitySheet` while photo captures are waiting in `queued_batch`
- **THEN** each photo row renders its `/api/recipes/{recipeId}/original/0` thumbnail (visible in the sheet only while `/recipes` awaits `hero.webp`), honest substate text, a `>= 48 CSS px` `Process now (~2 min)` button, and `Start overnight run (up to 24h)` when at least one item is in `collecting` substate

#### Scenario: Narrow 320px French and High Contrast AAA queue controls

- **WHEN** `CaptureActivitySheet` displays `queued_batch` items in French at `320 CSS px` / `200%` zoom or in High Contrast AAA mode
- **THEN** `Traiter maintenant` and `Lancer le traitement (24 h)` maintain `>= 48 CSS px` height, wrap cleanly without horizontal overflow, and preserve AAA contrast and focus restoration to the Home bar on close

### Requirement: Promote a queued batch capture to live processing

Authorized `POST /api/captures/{id}/process-now` SHALL promote the identified queued-batch capture workflow to `fast` live execution, marking any open batch items for that recipe `promoted_live`, re-dispatching unfinished extraction or parked hero tasks on live slots immediately, and returning HTTP 202. Late batch results for promoted items SHALL be discarded without overwriting live outputs. Demo Mode SHALL return HTTP 403 (`DemoAiUnavailable`).

#### Scenario: Process now rescues a queued recipe for tonight

- **WHEN** a household member activates `Process now (~2 min)` for a `queued_batch` capture
- **THEN** `POST /api/captures/{id}/process-now` returns HTTP 202, marks open batch items `promoted_live`, dispatches live extraction and `GenerateHero`, and transitions the item smoothly from `Queued overnight` to `Preparing`

#### Scenario: Non-promotable or missing capture returns 404 or 409

- **WHEN** `POST /api/captures/{id}/process-now` targets an unknown workflow ID or one no longer in a promotable queued-batch state
- **THEN** the API returns HTTP 404 for an absent workflow or HTTP 409 for a non-promotable workflow

### Requirement: Flush waiting collecting batch buckets on demand

Authorized `POST /api/captures/batch/flush` SHALL seal all non-empty collecting batch buckets for immediate submission to the AI batch poller and return HTTP 202 with flushed bucket and item counts. Calling flush when no collecting buckets exist SHALL succeed idempotently with zero counts. Demo Mode SHALL return HTTP 403 (`DemoAiUnavailable`).

#### Scenario: Manual Start overnight run seals collecting items

- **WHEN** a household member activates `Start overnight run (up to 24h)` while items are in `collecting` substate
- **THEN** `POST /api/captures/batch/flush` returns HTTP 202 with positive flushed counts and those items transition to `submitted` once dispatched

#### Scenario: Flush with no waiting buckets succeeds cleanly

- **WHEN** `POST /api/captures/batch/flush` is called while no collecting buckets have queued items
- **THEN** the API returns HTTP 202 with `flushedBuckets: 0` and `flushedItems: 0`

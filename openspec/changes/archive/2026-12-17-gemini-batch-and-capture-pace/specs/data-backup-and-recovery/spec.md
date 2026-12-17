# Spec Delta

## MODIFIED Requirements

### Requirement: Accept corpus rebuild requests and project live status

The system SHALL accept authenticated corpus rebuild requests with optional `executionTier` (`"economy"` or `"live"`, defaulting to `"economy"`) and expose live progress separately from acceptance. Economy rebuilds SHALL use economy text execution and batched hero generation while preserving Zero-AI `TryFastPathV3Async` when `force` is `false`.

#### Scenario: Enqueue corpus rebuild with default upgrade options

- **WHEN** an authenticated operator sends `POST /api/management/recipes/rebuild` with `{ "mode": "upgrade" }` and omits `executionTier`
- **THEN** the system persists a `recipe-corpus-rebuild` workflow instance with `executionTier = "economy"` and returns `202 Accepted` with the `taskId` without blocking on per-recipe processing

#### Scenario: Operator overrides corpus rebuild to live execution tier

- **WHEN** an authenticated operator sends `POST /api/management/recipes/rebuild` with `{ "mode": "rebuild", "executionTier": "live" }`
- **THEN** the system dispatches per-recipe rebuild workflows using live synchronous AI execution while still honoring the Zero-AI v3 fast path when `force` is `false`

#### Scenario: Inspect corpus rebuild progress

- **WHEN** an authenticated operator sends `GET /api/management/recipes/rebuild/status`
- **THEN** the system returns `200 OK` with `total`, `v3Count`, `v2Remaining`, `inProgress`, `failed`, and `failedRecipeIds`

## ADDED Requirements

### Requirement: Classify capture pace setting and batch tables in recovery and demo inventories

Exact online recovery and Demo Mode inventory checks SHALL recognize `capture_pace` as an authorized household `family_settings` key (preserving household preference across snapshots) and SHALL classify `ai_batch_jobs` and `ai_batch_job_items` as ephemeral provider-handle state cleared during Demo Mode capture, Demo reset, and exact restore so restored environments never poll stale external batch jobs.

#### Scenario: Demo inventory validation accepts capture_pace and batch tables

- **WHEN** Demo Mode baseline capture, Demo reset, or exact restore validates household schema and `family_settings` classifications
- **THEN** `capture_pace`, `ai_batch_jobs`, and `ai_batch_job_items` pass classification without unclassified-state errors

#### Scenario: Restore and Demo reset clear ephemeral AI batch handles

- **WHEN** an exact restore or automatic Demo Mode reset completes
- **THEN** `ai_batch_jobs` and `ai_batch_job_items` are cleared so the poller does not resume external provider handles from a prior state

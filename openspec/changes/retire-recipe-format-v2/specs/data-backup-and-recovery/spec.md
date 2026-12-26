# Spec Delta: data-backup-and-recovery

## MODIFIED Requirements

### Requirement: Accept corpus rebuild requests and project live status

The system SHALL accept authenticated disaster-recovery corpus rebuild requests (`mode: "rebuild"`) with optional `executionTier` (`"economy"` or `"live"`, defaulting to `"economy"`) and expose live progress separately from acceptance. Economy rebuilds SHALL use economy text execution and batched hero generation while preserving Zero-AI `TryFastPathV3Async` when `force` is `false`.

#### Scenario: Enqueue corpus rebuild with default upgrade options

- **WHEN** an authenticated operator sends `POST /api/management/recipes/rebuild` with `{ "mode": "rebuild" }` (or omits `mode`) and omits `executionTier`
- **THEN** the system persists a `recipe-corpus-rebuild` workflow instance with `mode = "rebuild"` and `executionTier = "economy"` and returns `202 Accepted` with the `taskId` without blocking on per-recipe processing

#### Scenario: Operator overrides corpus rebuild to live execution tier

- **WHEN** an authenticated operator sends `POST /api/management/recipes/rebuild` with `{ "mode": "rebuild", "executionTier": "live" }`
- **THEN** the system dispatches per-recipe rebuild workflows using live synchronous AI execution while still honoring the Zero-AI v3 fast path when `force` is `false`

#### Scenario: Inspect corpus rebuild progress

- **WHEN** an authenticated operator sends `GET /api/management/recipes/rebuild/status`
- **THEN** the system returns `200 OK` with `total`, `v3Count`, `inProgress`, `failed`, and `failedRecipeIds` (without `v2Remaining`)

## REMOVED Requirements

### Requirement: Upgrade active v2 recipes in place while preserving edits and history

**Reason**: Every active household deployment has upgraded to strict Schema.org Recipe v3 (`contentSchemaVersion: 3`) with fresh v3 snapshots (`Slice 0` pre-flight), and PostgreSQL enforces `content_schema_version = 3`. Retaining an in-place v2-to-v3 upgrade mode is no longer needed.
**Migration**: Use `POST /api/management/recipes/rebuild` with `mode: "rebuild"` (`task recipes:rebuild`) for bare-metal disaster recovery from `recipe.info`, valid v3 `recipe.json` (Zero-AI fast path), and `original/*` files.

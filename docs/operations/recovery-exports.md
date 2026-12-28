# Recovery exports

This runbook covers **in-place operational disk sync** (`sync/to-disk` and `sync/from-disk`). It is separate from:

- **Exact household recovery snapshots** (`POST /api/management/recovery/snapshots` and `restore/{snapshotId}`) — see [Online exact household recovery](exact-recovery.md).
- **Disconnected recipe library export & import** (`POST /api/management/recipes/export` and `POST /api/management/recipes/import`), which write a scrubbed, portable recipe bundle under `DATA_ROOT/exports/<exportId>/` for another household without touching the live store — see [DEPLOY.md](../../DEPLOY.md) and [`api/src/RestClient/04-management.rest`](../../api/src/RestClient/04-management.rest).

The existing authenticated `POST /api/management/sync/to-disk` operation queues an in-place operational disk sync. Whenever that workflow runs, it stages and atomically publishes a `DATA_ROOT/sync/` bundle containing five streamed files:

- `sync/household-state.json`: bounded coupled aggregates (`members`, `supperServings`, `calendarEvents` with nested `dishes`, `hostingOccasions` with nested `guestTokens`, `groceryExtras`, and `recipeImportReports`).
- `sync/weekly-plans.jsonl`: one weekly plan JSON record per line (preserving `groceryState`, `groceryItems`, `groceryCheckedDemandBaselines`, and `groceryDemandEvidence`).
- `sync/ingredient-categories.csv`: streaming RFC-4180 CSV with quoted multiline fields and invariant confidence values across machine cultures.
- `sync/weekly-household-interest.jsonl`: versioned JSONL stream (line 1 metadata header followed by sorted aggregate rows).
- `sync/search-embeddings.jsonl`: one ready recipe embedding/fingerprint record per line (replacing live per-recipe `recipes/{id}/search.index.json` sidecars).

Empty member, planning, or grocery-extra collections replace older values with empty collections. Per-recipe `recipe.info` and `recipe.json` writes are dirty-checked and skipped when disk bytes already match. After `DATA_ROOT/sync/` is atomically published, retired loose top-level sync files, live `recipes/{id}/search.index.json` sidecars, and default `DATA_ROOT/workflows/*.yaml` copies are removed. The existing workflow/task status reports completion separately from request acceptance; no new schedule is introduced.

Recipe content files use current Schema.org Recipe v3 structured recipe content (`contentSchemaVersion: 3`); retired transitional wrapper envelopes (`backupContentVersion` and `format`) are rejected (`InvalidDataException`) rather than unwrapped. Category CSV supports quoted multiline fields and invariant confidence values across machine cultures.

Current structured exports retain nullable positive `servings` as the stored ingredient basis, together with raw `recipeYield` metadata. A present count or explicit null is authoritative on merge restore and disk sync. Legacy non-wrapper raw recipe JSON without `servings` derives the count conservatively from decoded `recipeYield`. A malformed present count is a whole-record load error. Neither field is added to `recipe.info`, and quantities are never scaled.

Recipe editing can correct a known count or add a missing one with `PATCH /api/recipes/{id}` and `{ "servings": 3 }`. A supplied count must be a whole integer from 1 to 2147483647; null is invalid, and omission preserves the saved count or null. Saving changes the database count and export freshness, leaving raw recipeYield, ingredient quantities and recipe.info unchanged. A current export with corrected servings 3 and raw yield “4 portions” restores/synchronizes as 3; compatible exact snapshots retain the saved column directly. Repeated restore remains authoritative. Deliberate new extraction replaces the ingredient basis and derives its count again; backfill preserves known manual counts, including concurrent saves.

Use `POST /api/management/sync/from-disk` for the existing intentional merge/hydration behavior. It keeps unrelated destination rows and preserves history and grocery extras when an export omits their artifact. An explicit empty version-1 history sidecar clears its aggregate scope; an explicit empty grocery-extra artifact adds no occurrences and does not turn merge/hydration into exact replacement. The legacy disaster-recovery attribution helper has been retired.

Only exports written by this version (`DATA_ROOT/sync/`) are supported. Restore reads `DATA_ROOT/sync/` exclusively, reports an error and leaves the calendar untouched for a legacy `recipeId` calendar entry or a prepared event whose nested `dishes` array is empty or invalid, rejects a recipe whose `ingredients` is a serialized string, and ignores the retired `category` field. Run `sync/to-disk` after upgrading to refresh an older export and prune retired root files.

These in-place exports are **not yet an independent disaster-recovery backup**. This slice does not establish complete recipe membership, media reconstruction, whole-set validation or recoverable database/filesystem publication. Keep a separately verified backup of data and media; a second directory on the same disk does not protect against disk loss. The separate online exact-snapshot operation is documented in [Online exact household recovery](exact-recovery.md) and tracked in [issue #244](https://github.com/AlexandreBrisebois/whats-for-supper/issues/244). Do not run restore against household data to test this change.

Grocery-extra artifacts also retain the original accepted creation name when known, so a creation retry can survive a later rename. Legacy rows or artifacts without that fact preserve their retained name; the original pre-rename spelling cannot be reconstructed. A merge that would invalidate retained destination lineage is reported and skipped before extra rows change.

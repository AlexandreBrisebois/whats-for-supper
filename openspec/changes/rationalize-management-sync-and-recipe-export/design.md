# Design

## Context and Existing Ownership

Management operations currently span three overlapping surfaces:

- **Full-fidelity point-in-time recovery**: `api/src/RecipeApi/Controllers/RecoveryController.cs` (`RecoverySnapshotService*.cs`) and Demo Mode snapshots (`demo-capture`, `demo-restore`). These own exact, hashed, full-household point-in-time snapshots and remain unchanged.
- **Operational in-place disk sync**: `api/src/RecipeApi/Controllers/ManagementController.cs` currently exposes `POST /api/management/backup` (`db-backup` → `BackupDatabase`) and `POST /api/management/seed` (`db-restore` → `RestoreDatabase`), backed by `ManagementBackupService`, `ManagementRestoreService`, `ManagementSeedService`, `ManagementSearchService`, and `ManagementArtifactRestoreService` under `api/src/RecipeApi/Services/Management/`. `api/src/RecipeApi/Workflows/dreaming.yaml` launches `db-backup` nightly, and `ManagementDreamingReportService.cs` reads the latest `db-backup` workflow status.
- **Retired member-attribution helper**: `POST /api/management/disaster-recovery` (`db-disaster-recovery` → `DisasterRecovery`) calls `ManagementMemberRecoveryService.DisasterRecoveryAsync()`, which only appends placeholder `"Recovered Member xxxx"` rows to `family-members.json`.
- **Single-recipe HTTP sharing**: `api/src/RecipeApi/Services/Recipes/RecipeShareBundleService.cs` handles one-off sharing over HTTP and is unchanged.
- **PWA consumers**: A repository scan confirms `pwa/src/` contains no hand-written callers of `/api/management/backup`, `/api/management/seed`, or `/api/management/disaster-recovery` (only Kiota-generated client files under `pwa/src/lib/api/generated/`).

## Decisions and Tradeoffs

1. **Clean rename of operational sync (`sync/to-disk` & `sync/from-disk`) and removal of `disaster-recovery`**
   - _Choice_: Replace `/api/management/backup` (`db-backup`) with `/api/management/sync/to-disk` (`sync-to-disk`), replace `/api/management/seed` (`db-restore`) with `/api/management/sync/from-disk` (`sync-from-disk`), and remove `/api/management/disaster-recovery` (`db-disaster-recovery` + `DisasterRecovery` processor + `DisasterRecoveryAsync`).
   - _Alternative_: Keep deprecated aliases for `/backup` and `/seed`. Rejected because there are no PWA callers and keeping overlapping names preserves the exact ambiguity this change removes.
   - _Processor names_: Register `SyncToDisk` and `SyncFromDisk` in `ManagementProcessor` and `Program.cs` (retiring `BackupDatabase`, `RestoreDatabase`, and `DisasterRecovery`), and update `WorkflowController.IsDemoManagementWorkflow` / `IsDemoManagementProcessor` to guard `sync-from-disk` (`SyncFromDisk`) and `recipes-import` (`ImportRecipes`).

2. **Disconnected recipe export/import under `DATA_ROOT/exports/<exportId>/`**
   - _Choice_: Write exports to `DATA_ROOT/exports/<exportId>/` (outside `DATA_ROOT/recipes/`) with a `manifest.json` (`schemaVersion: 1`, `exportedAtUtc`, `recipeCount`, `includeEmbeddings`, `embeddingModel`, `includeNotes`, `hasIngredientCategories`), `ingredient-categories.csv`, and `recipes/<recipeId>/`.
   - _Why_: Operators on NAS/Docker setups already mount `DATA_ROOT`; keeping exports in `DATA_ROOT/exports/` makes copying a single folder between deployments trivial while guaranteeing `sync-from-disk` (which scans `DATA_ROOT/recipes/`) never accidentally ingests an export folder.
   - _Security_: `exportId` on import is strictly validated as a single safe path segment (`[a-zA-Z0-9._-]+`, no `/`, `\`, or `..`) and resolved path is verified to remain strictly inside `DATA_ROOT/exports/`.

3. **Scrubbing and embedding reuse rules**
   - _Choice_: On export, `RecipeLibraryExportService` reads ready, non-deleted recipes (`IsReady && DeletedAt == null`) under the same read-consistent boundary as `ManagementBackupService`, copies retained media (`hero.webp`, `original/*`, `source.pdf`, `pages/*`), writes top-level `https://schema.org/Recipe` `recipe.json`, and writes scrubbed `recipe.info` (`addedBy: null`, `rating: 0`, `lastCookedDate: null`, `deletedAt: null`, `cookedSuppressed: false`, `rotationHumanOff: false`, `rotationSource: "Unknown"` if `"Human"`, `notes: null` when `includeNotes` is `false`).
   - _Embeddings_: When `includeEmbeddings` is `true`, `ManagementSearchService` computes the source fingerprint against the **scrubbed** recipe projection (`RecipeSearchDocumentBuilder.Build(scrubbedRecipe)`). If the stored `EmbeddingFingerprint` still matches (i.e. notes were empty or `includeNotes` was `true`), `search.index.json` is written with `embeddingStatus: "ready"` and the vector; otherwise it is marked `"pending"`. When `includeEmbeddings` is `false`, no `search.index.json` is written.
   - _Import_: `RecipeLibraryImportService` reuses `ManagementSeedService` parsing/derivation, `ManagementArtifactRestoreService.RestoreIngredientCategoriesAsync` (parameterized by CSV path), and `ManagementSearchService.RestoreSidecarsAsync` (parameterized by `recomputeEmbeddings`). If `recomputeEmbeddings` is `true` or any imported recipe ends up with `embeddingStatus == "pending"`, the workflow enqueues a single `search-reconciliation` workflow after commit.

4. **Attribution without ghost family members**
   - _Choice_: `recipes-import` accepts an optional `attributedMemberId`. If provided, it is validated against `db.FamilyMembers` before mutating state; if omitted, `AddedBy` is stored as `null` and `CreatePlaceholderMembersAsync` is never called.

## First Observable Slice

1. Update `specs/openapi.yaml` (and modular `specs/openapi/` if mirrored) with the renamed `sync/to-disk` & `sync/from-disk`, removed `disaster-recovery`, and new `recipes/export` & `recipes/import` operations, then regenerate the Kiota client.
2. Wire `ManagementController`, `WorkflowController`, `ManagementProcessor`, `Program.cs`, and YAML definitions (`sync-to-disk.yaml`, `sync-from-disk.yaml`, `recipes-export.yaml`, `recipes-import.yaml`, `dreaming.yaml`).
3. Exercise an end-to-end integration test against PostgreSQL: export a household containing ready recipes, soft-deleted recipes, ratings/notes, and embeddings into `DATA_ROOT/exports/<id>/` (both `includeEmbeddings: true` and `false`), then import into a clean DB with zero family members and verify `AddedBy == null`, zero placeholder members, preserved `IsVegetarian` and `ingredient_categories`, and expected `recipe_search_documents` status (`ready` vs `pending` + queued `search-reconciliation`).

## State, Concurrency and Recovery

- Both `recipes-export` and `recipes-import` run asynchronously through `WorkflowOrchestrator` and `WorkflowWorker` with standard retry/lease semantics.
- `recipes-export` stages into `DATA_ROOT/exports/.pending-<exportId>/` and atomically renames to `DATA_ROOT/exports/<exportId>/` once `manifest.json` is written, preventing `recipes-import` from reading a half-written export.
- `recipes-import` validates `manifest.json` and `attributedMemberId` (when supplied) before copying any media or mutating PostgreSQL rows.
- `conflictPolicy: "skip"` (default) makes repeated runs of `recipes-import` idempotent on existing recipe IDs; `conflictPolicy: "overwrite"` replaces existing live recipe files and metadata for matching IDs.

## Persistence and Side Effects

- **Export**: Read-only against PostgreSQL (using `LOCK TABLE recipes IN SHARE MODE` / `VotingBoundary` snapshot consistency without blocking ordinary reads); writes only to `DATA_ROOT/exports/.pending-<exportId>/` → `DATA_ROOT/exports/<exportId>/`.
- **Import**: Copies each eligible recipe's media into `DATA_ROOT/recipes/<recipeId>/`, upserts `recipes`, `ingredient_categories`, and `recipe_search_documents`, and optionally enqueues `search-reconciliation`. Media copy happens per recipe before its DB row is marked ready; if a single recipe fails to load, the error is counted and logged without aborting remaining recipes, matching `ManagementSeedService` isolation semantics.

## Compatibility, Rollout and Reversal

- **Breaking API/workflow rename**: `/api/management/backup`, `/api/management/seed`, and `/api/management/disaster-recovery` are removed in favor of `/api/management/sync/to-disk`, `/api/management/sync/from-disk`, and `/api/management/recipes/{export,import}`.
- **Startup workflow seeding**: On startup, `RecipeApi` copies packaged YAML files (`sync-to-disk.yaml`, `sync-from-disk.yaml`, `recipes-export.yaml`, `recipes-import.yaml`, updated `dreaming.yaml`). Any stale `db-backup` / `db-restore` / `db-disaster-recovery` workflow definitions in a persisted workflow directory will no longer be triggered by the API or Dreaming.
- **No database schema migration required**: All entities (`recipes`, `ingredient_categories`, `recipe_search_documents`, `workflow_instances`) already support nullable `AddedBy` and existing columns.

## Operational Diagnosis

- `GET /api/management/status` surfaces the latest run across `sync-to-disk`, `sync-from-disk`, `recipes-export`, `recipes-import`, `demo-capture`, and `demo-restore`.
- `recipes-export` returns a structured result JSON (`exportId`, `exportPath`, `recipesExported`, `recipesSkipped`, `sidecarsWritten`, `includeEmbeddings`, `includeNotes`).
- `recipes-import` returns a structured result JSON (`exportId`, `recipesImported`, `recipesSkipped`, `recipesOverwritten`, `categoriesMerged`, `embeddingsReused`, `embeddingsPending`, `searchReconciliationQueued`, `errors`).
- `ManagementDreamingReportService` queries `sync-to-disk` for the latest nightly disk-sync status in `DATA_ROOT/reports/dreaming-YYYY-MM-DD.md`.

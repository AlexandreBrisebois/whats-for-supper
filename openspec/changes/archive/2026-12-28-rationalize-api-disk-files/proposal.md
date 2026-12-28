# Proposal

## Why

**Priority:** `P1 Should-Have` (self-hosted NAS reliability, crash-safe operational sync, and bounded memory/storage hygiene).

Self-hosted household operators mounting `DATA_ROOT` (`/data` → `./data/app` on Synology NAS) currently suffer torn-write hazards, nightly NAS write amplification, multi-megabyte `.NET` Large Object Heap (LOH) spikes, and unbounded file accumulation across five observed paths:

1. **11 loose, non-atomic top-level files in `DATA_ROOT`** (`api/src/RecipeApi/Services/Management/ManagementBackupService.cs`): `sync-to-disk` writes 9 of 11 root files in place (`File.WriteAllTextAsync`) across a multi-second window (`family-members.json`, `weekly-plans.json`, `calendar-events.json`, `supper-dishes.json`, `hosting-occasions.json`, `hosting-guest-tokens.json`, `ingredient-categories.csv`, `recipe-import-reports.json`, `grocery-extras.json`, plus `.tmp`-moved `supper-servings.json` and `weekly-household-interest.json`), even though `ManagementCalendarBackupReader.cs` and `ManagementRestoreService.cs` enforce hard cross-file invariants (`calendar-events.json` ↔ `supper-dishes.json`, `hosting-occasions.json` ↔ `hosting-guest-tokens.json`).
2. **Whole-file UTF-16 LOH allocations (`>= 85 KB`) and N+1 category upserts**: Every sync reader—including `ManagementSharedHelpers.ReadCsvRecordsAsync` (`File.ReadAllTextAsync` + `VisualBasic.TextFieldParser`) and `weekly-plans.json` (`1.5 MB` UTF-8 → `3.0 MB` UTF-16 LOH string)—loads entire files into RAM at once, followed by per-row `FindAsync` database round-trips in `ManagementArtifactRestoreService.cs`.
3. **Nightly `3 × N` per-recipe write amplification**: `sync-to-disk` unconditionally overwrites `recipes/{id}/recipe.info`, `recipes/{id}/recipe.json`, and `recipes/{id}/search.index.json` (stamping a fresh `exportedAt` timestamp) for every recipe in the library every night during Dreaming (`06:00 UTC`), churning ~600–1,500 NAS files and backup deltas on completely idle days, while `ImageService.ReplaceHeroImageAsync` also writes unserved 2K `recipes/{id}/original/hero-master.*` intermediates that bloat snapshots and portable exports.
4. **Redundant & orphaned workflow copies in `/data/workflows/*.yaml` (`WorkflowSeeder.cs`)**: Startup copies 16 immutable build-time `.yaml` files into `DATA_ROOT/workflows/` and never deletes retired workflows (such as `classify-recipe-vegetarian.yaml`, `recipe-categorization-backfill.yaml`, and `vegetarian-classification-backfill.yaml` retired in `2e90ba33`, or earlier `db-backup.yaml` / `db-restore.yaml` / `db-disaster-recovery.yaml`).
5. **Unbounded daily Dreaming reports (`ManagementDreamingReportService.cs`)**: Nightly maintenance writes `DATA_ROOT/reports/dreaming-YYYY-MM-DD.md` (`365` files/year) with zero API/PWA readers and zero retention pruning.

**North Star household payoff (`docs/design/creative-direction-north-star.md`):** Keeping the household's self-hosted cookbook quiet, dependable, and crash-safe in the background ensures families never lose meal plans or wear out their home NAS with silent maintenance churn—so supper remains _"one less thing weighing on me."_

## Outcome and Scope

Rationalize operational disk files under `DATA_ROOT` into an atomically published, `O(1)`-streamed `/data/sync/` bundle (`5` cohesive files replacing `11` loose root files + `N` live `search.index.json` sidecars), eliminate `/data/workflows/*.yaml` NAS seeding and unserved `original/hero-master.*` writes, cap Dreaming reports to a single atomic `/data/reports/dreaming-latest.md`, and gate nightly per-recipe `recipe.info`/`recipe.json` sync writes on content change.

### Resolved Decisions

- **D1 (Streamed `/data/sync/` split & lossless `GroceryDemandEvidence` preservation):** Stage operational sync output into `DATA_ROOT/sync/.pending-<guid>/` (`fsync` + atomic directory replacement to `DATA_ROOT/sync/`) containing five files split by relational coupling vs. row-streaming memory profile:
  1. `household-state.json` (`FileStream` JSON): bounded coupled aggregates—`members`, `supperServings`, `calendarEvents` (with nested `dishes`), `hostingOccasions` (with nested `guestTokens`), `groceryExtras`, and `recipeImportReports`.
  2. `weekly-plans.jsonl` (`O(1)` line-streamed JSONL, 1 `WeeklyPlan` per line): preserves full `groceryState`, `groceryItems`, `groceryCheckedDemandBaselines`, and `groceryDemandEvidence` losslessly for `GroceryWeekPlanReconciler` check-lineage reconciliation without allocating multi-megabyte UTF-16 strings on the LOH.
  3. `ingredient-categories.csv` (`O(1)` `StreamReader`/`StreamWriter` + batched DB upserts): preserves ~2.4× denser tabular storage and shares one streaming Zero-PII CSV codec with Boundary 3 `DATA_ROOT/exports/<exportId>/ingredient-categories.csv`.
  4. `weekly-household-interest.jsonl` (`O(1)` line-streamed JSONL: line 1 metadata envelope `{"version":1,"generation":"..."}` followed by sorted interest rows).
  5. `search-embeddings.jsonl` (`O(1)` line-streamed JSONL: 1 ready recipe vector/fingerprint record per line), retiring `N` live `recipes/{id}/search.index.json` sidecars while keeping Boundary 3 `DATA_ROOT/exports/<exportId>/recipes/{id}/search.index.json` and `wfs-share` v2.0 untouched.
- **D2 (Clean cutover with post-publish legacy cleanup):** Matching the clean-cutover precedent of `2026-12-07-rationalize-management-sync-and-recipe-export` (`docs/operations/recovery-exports.md`), `sync-from-disk` reads `DATA_ROOT/sync/` exclusively (no zombie dual-format legacy root readers). Once `sync-to-disk` atomically publishes `DATA_ROOT/sync/`, it removes any retired top-level legacy sync files, live `recipes/{id}/search.index.json` sidecars, default `DATA_ROOT/workflows/*.yaml` copies, and dated `DATA_ROOT/reports/dreaming-YYYY-MM-DD.md` files.
- **D3 (Packaged read-only workflow definitions):** Link `src/RecipeApi/Workflows/*.yaml` deterministically to `Workflows/` in `api/RecipeApi.csproj` output, change `WorkflowRootResolver` default fallback from `{DataRoot}/workflows` to `Path.Combine(AppContext.BaseDirectory, "Workflows")` (preserving explicit `WORKFLOWS_ROOT` / `WorkflowsRoot` overrides for isolated tests), and delete `WorkflowSeeder.cs`.
- **D4 (Single bounded Dreaming report):** Replace dated `DATA_ROOT/reports/dreaming-YYYY-MM-DD.md` files with a single atomically overwritten `DATA_ROOT/reports/dreaming-latest.md` (and prune any legacy `dreaming-*.md` files in `DATA_ROOT/reports/`).
- **D5 (Dirty-checked recipe sync & `hero-master` retirement):** During `sync-to-disk`, write `recipes/{id}/recipe.info` and `recipes/{id}/recipe.json` atomically only when serialized bytes differ from disk, and retire `IRecipeStore.SaveHeroMasterAsync` (`recipes/{id}/original/hero-master.*`) so `hero.webp` is the sole persisted generated hero artifact.

### Explicit Deferrals and Non-Goals

- **No changes to Exact Recovery or Demo Snapshot formats (`RecoveryCaptureCoordinator`, manifest v3 / demo v4):** Deduplicating `tables/*.json` and `recipes/{id}/recovery-row.json` inside `Recovery:BackupRoot` and `DATA_ROOT/demo/` requires a snapshot manifest version bump (`v3 → v4` / `v4 → v5`) and operator recapture; deferred to a dedicated recovery-format slice.
- **No changes to Boundary 1 `recipe.json` vs. `recipe.info` separation or Boundary 3 portable bundles:** `recipes/{id}/recipe.json` remains strict Zero-PII Schema.org Recipe v3; `DATA_ROOT/exports/<exportId>/` (`manifest.json` `schemaVersion: 2`, `ingredient-categories.csv`, per-recipe `search.index.json`) and `GET /api/recipes/{id}/share` (`wfs-share` `2.0`) remain unchanged.
- **No changes to `LocalRecipeStore` vs. `RecipeRepository` class split or Serilog `logs/recipeapi-.log`:** Unifying `IRecipeStore` and `RecipeRepository` across AI processor unit tests is orthogonal internal refactoring, and retiring `Serilog.Sinks.File` (`logs/recipeapi-.log` in `api/appsettings.json`) is already owned by active change `native-structured-logging`.
- **Zero OpenAPI or PWA changes:** `POST /api/management/sync/to-disk` and `POST /api/management/sync/from-disk` wire contracts in `specs/openapi/paths/management.yaml` are unchanged.

## What Changes

- **BREAKING (Operational On-Disk Sync Format):** Replace the 11 loose `DATA_ROOT/*` operational sync files and per-recipe `DATA_ROOT/recipes/{id}/search.index.json` sidecars with an atomically staged, `O(1)`-streamed `DATA_ROOT/sync/` directory (`household-state.json`, `weekly-plans.jsonl`, `ingredient-categories.csv`, `weekly-household-interest.jsonl`, `search-embeddings.jsonl`); clean up retired legacy files after `DATA_ROOT/sync/` commits.
- **Streamed CSV & JSONL Codecs + Batched Category Upserts:** Replace `File.ReadAllTextAsync` + `VisualBasic.TextFieldParser` and per-row `FindAsync` category restores with streaming `FileStream` / `StreamReader` / `StreamWriter` readers and batched `Where(ic => keys.Contains(ic.NormalizedKey))` upserts across `ManagementBackupService`, `ManagementRestoreService`, `ManagementArtifactRestoreService`, `ManagementInterestBackupService`, `ManagementSupperServingsBackupService`, and `ManagementSearchService`.
- **Dirty-Checked Nightly Recipe Metadata Writes:** Skip rewriting `recipes/{id}/recipe.info` and `recipes/{id}/recipe.json` during `sync-to-disk` when disk bytes already match serialized output, and write via atomic `.tmp` + `File.Move` when changed.
- **Retire `WorkflowSeeder` & Default `DATA_ROOT/workflows/` Copies:** Package `Workflows/*.yaml` directly under `AppContext.BaseDirectory/Workflows` in `api/RecipeApi.csproj`, resolve `WorkflowRootResolver` default root there, and delete `api/src/RecipeApi/Infrastructure/WorkflowSeeder.cs`.
- **Bounded Dreaming Maintenance Report:** Overwrite `DATA_ROOT/reports/dreaming-latest.md` atomically in `ManagementDreamingReportService` and prune legacy `dreaming-YYYY-MM-DD.md` files.
- **Retire Unserved `original/hero-master.*` Writes:** Remove `SaveHeroMasterAsync` from `IRecipeStore`, `LocalRecipeStore`, `InMemoryRecipeStore`, and `ImageService.ReplaceHeroImageAsync`.

## Capabilities

### New Capabilities

<!-- None. All changes modify existing capabilities. -->

### Modified Capabilities

- `data-backup-and-recovery`: Replace loose top-level `DATA_ROOT` sync artifacts and live per-recipe `search.index.json` sidecars with the atomically staged, streamed `DATA_ROOT/sync/` bundle (`household-state.json` with nested `dishes` and `guestTokens`, `weekly-plans.jsonl`, `ingredient-categories.csv`, `weekly-household-interest.jsonl`, `search-embeddings.jsonl`) and skip unchanged nightly `recipe.info`/`recipe.json` disk writes.
- `scheduled-maintenance`: Replace unbounded dated `reports/dreaming-YYYY-MM-DD.md` files with a single atomically overwritten `reports/dreaming-latest.md` and legacy report cleanup.
- `supper-dishes`: Align operational management backup/restore requirements with nested `calendarEvents[].dishes` inside `DATA_ROOT/sync/household-state.json` (while preserving exact recovery snapshots and Demo reset).

## Impact

- **API Packaging & Infrastructure:** `api/RecipeApi.csproj`, `api/src/RecipeApi/Program.cs`, `api/src/RecipeApi/Infrastructure/WorkflowRootResolver.cs`, removal of `api/src/RecipeApi/Infrastructure/WorkflowSeeder.cs`, `api/src/RecipeApi/Infrastructure/IRecipeStore.cs`, `api/src/RecipeApi/Infrastructure/LocalRecipeStore.cs`.
- **Management & Media Services:** `api/src/RecipeApi/Services/Management/ManagementBackupService.cs`, `ManagementRestoreService.cs`, `ManagementArtifactRestoreService.cs`, `ManagementCalendarBackupReader.cs`, `ManagementInterestBackupService.cs`, `ManagementMemberRecoveryService.cs`, `ManagementSearchService.cs`, `ManagementSharedHelpers.cs`, `ManagementSupperServingsBackupService.cs`, `ManagementDreamingReportService.cs`, `RecipeLibraryExportService.cs`, `RecipeLibraryImportService.cs`, `api/src/RecipeApi/Services/Recipes/ImageService.cs`.
- **Tests:** `api/src/RecipeApi.Tests/Infrastructure/WorkflowRootResolverTests.cs`, removal of `HeroMasterStoreTests.cs`, `api/src/RecipeApi.Tests/Integration/BilingualShoppingIdentityPostgresTests.ProcessRestart.cs`, `ApplicationClockTests.cs`, `GroceryExtraRecoveryPostgresTests.cs`, `HostingBackupIntegrationTests.cs`, `ManagementBackupIntegrationTests.cs`, `PreparedCalendarMergeTests.cs`, `RecipeLibraryExportTests.cs`, `RecoveryExportFreshnessTests.cs`, `SupperDishesBackupIntegrationTests.cs`, `SupperServingsPostgresTests.Lifecycle.cs`, `api/src/RecipeApi.Tests/Services/Management/ManagementRestoreServiceTests.cs`, `api/src/RecipeApi.Tests/Services/ManagementServiceTests.cs`, Dreaming report unit/integration tests.
- **Operations & Agent Docs:** `DEPLOY.md`, `docs/operations/recovery-exports.md`, `docs/operations/weekly-family-interest.md`, `.agents/skills/workflow-author/SKILL.md`.

# Design

## Context and Existing Ownership

Operational disk persistence under `DATA_ROOT` (`api/src/RecipeApi/Infrastructure/DataRootResolver.cs`, `/data` in Docker / `./data/app` on Synology) currently spans five separate code owners:

1. **Operational in-place sync (`POST /api/management/sync/to-disk` & `sync/from-disk`):**
   - `api/src/RecipeApi/Services/Management/ManagementBackupService.cs` holds a `VotingBoundary` snapshot + `LOCK TABLE recipes IN EXCLUSIVE MODE` transaction and writes 11 loose files directly into `DATA_ROOT` (`family-members.json`, `weekly-plans.json`, `calendar-events.json`, `supper-dishes.json`, `hosting-occasions.json`, `hosting-guest-tokens.json`, `ingredient-categories.csv`, `recipe-import-reports.json`, `grocery-extras.json`, `supper-servings.json`, `weekly-household-interest.json`), plus rewrites `recipes/{id}/recipe.info`, `recipes/{id}/recipe.json`, and `recipes/{id}/search.index.json` (`ManagementSearchService.cs`) for every active or history-referenced recipe on every run.
   - `api/src/RecipeApi/Services/Management/ManagementRestoreService.cs` orchestrates merge/hydration across `ManagementMemberRecoveryService.cs`, `ManagementSeedService.cs`, `ManagementArtifactRestoreService.cs`, `ManagementCalendarBackupReader.cs`, `ManagementSearchService.cs`, `ManagementSupperServingsBackupService.cs`, and `ManagementInterestBackupService.cs`.
   - `api/src/RecipeApi/Services/Management/ManagementSharedHelpers.cs` currently uses `File.ReadAllTextAsync` for JSON and CSV (`Microsoft.VisualBasic.FileIO.TextFieldParser`), allocating multi-megabyte UTF-16 strings on the `.NET` Large Object Heap (`>= 85 KB`) before materializing full object lists in RAM.
2. **Grocery check-lineage reconciliation (`WeeklyPlan.GroceryDemandEvidence`):**
   - `api/src/RecipeApi/Services/Grocery/GroceryWeekPlanReconciler.cs`, `GroceryMutationService.cs`, and `GroceryPresentationService.cs` read `WeeklyPlan.GroceryDemandEvidence` (`GroceryDemandEvidence.SameLineage` / `ChangesPurchaseMeaning`) alongside `GroceryState`, `GroceryItems`, and `GroceryCheckedDemandBaselines`. Stripping `GroceryDemandEvidence` during sync would discard purchase-meaning baseline facts for checked items.
3. **Packaged workflow definitions (`WorkflowRootResolver` & `WorkflowSeeder`):**
   - `api/RecipeApi.csproj` copies `src/RecipeApi/Workflows/*.yaml` (currently 16 files after commit `2e90ba33`) to build output. `Program.cs` invokes `WorkflowSeeder.SeedCoreWorkflows` on every boot to copy them into `DATA_ROOT/workflows/`, leaving retired `.yaml` files orphaned forever. `WorkflowRepository.cs` is strictly read-only (`GetWorkflowYamlAsync`).
4. **Nightly Dreaming reports (`ManagementDreamingReportService`):**
   - `api/src/RecipeApi/Services/Management/ManagementDreamingReportService.cs` writes `DATA_ROOT/reports/dreaming-YYYY-MM-DD.md` nightly without retention pruning; no API endpoint or PWA client reads these files.
5. **Hero image storage (`LocalRecipeStore` & `ImageService`):**
   - `api/src/RecipeApi/Services/Recipes/ImageService.cs` (`ReplaceHeroImageAsync`) calls `IRecipeStore.SaveHeroMasterAsync` (`LocalRecipeStore.cs`), saving an unserved 2K `recipes/{id}/original/hero-master.*` file that `RecoveryCaptureCoordinator.cs` and `RecipeLibraryExportService.cs` copy into every backup and portable export.

**Preserved external/sibling owners (untouched):**
- Exact household snapshots (`RecoveryCaptureCoordinator.cs`, `RecoverySnapshotReader.cs` manifest v3) and Demo Mode baselines (`RecoveryDemoBaselineCoordinator.cs` manifest v4).
- Boundary 3 Zero-PII / Zero-AI portable library exports (`RecipeLibraryExportService.cs`, `RecipeLibraryImportService.cs` under `DATA_ROOT/exports/<exportId>/`) and single-recipe shares (`RecipeShareBundleService.cs`).
- Container log-sink removal (`api/appsettings.json` `logs/recipeapi-.log`), owned by open change `native-structured-logging`.

## Decisions and Tradeoffs

### 1. Operational Sync File Partitioning (`Design-It-Twice`)

- **Option A (Single monolithic `sync/household-state.json`):** Embed all 11 root artifacts—including `weeklyPlans` (`1.5 MB+`), `ingredientCategories` (`1,450–8,000+` rows), `weeklyHouseholdInterest` (`141 KB+`, unbounded weekly growth), and `searchEmbeddings` (`6–10 MB+` of `1536`-float vectors)—into one top-level JSON document.
  - *Drawback:* Deserializing or buffering a 10–15 MB composite JSON graph requires either complex custom state-machine `Utf8JsonReader` dispatch across sections or multi-megabyte LOH allocations, inflates tabular `ingredient_categories` by ~2.4× over CSV, and duplicates the CSV codec still required by `DATA_ROOT/exports/<exportId>/ingredient-categories.csv`.
- **Option B (Atomically staged `DATA_ROOT/sync/` bundle of 5 profile-matched streamed files — Strong Recommendation):** Stage one coherent directory `DATA_ROOT/sync/.pending-<guid>/` and publish it as `DATA_ROOT/sync/` containing:
  1. `household-state.json` (`FileStream` + `JsonSerializer.SerializeAsync` / `DeserializeAsync`): bounded coupled relational state (`schemaVersion: 1`, `exportedAtUtc`, `members`, `supperServings`, `calendarEvents` with nested `dishes`, `hostingOccasions` with nested `guestTokens`, `groceryExtras`, `recipeImportReports`).
  2. `weekly-plans.jsonl` (`StreamWriter` / `StreamReader.ReadLineAsync`, 1 `WeeklyPlan` JSON record per line): `O(1)` ~20 KB peak buffer per week while preserving `groceryState`, `groceryItems`, `groceryCheckedDemandBaselines`, and `groceryDemandEvidence` losslessly.
  3. `ingredient-categories.csv` (streaming RFC-4180 state-machine CSV reader/writer over `FileStream` + batched 500-key DB lookup/upserts, dropping `Microsoft.VisualBasic.FileIO.TextFieldParser` and `File.ReadAllTextAsync`): ~2.4× denser than JSON and shared directly with `RecipeLibraryExportService` / `RecipeLibraryImportService`.
  4. `weekly-household-interest.jsonl` (line 1 header `{"version":1,"generation":"<guid>"}` followed by 1 `WeeklyHouseholdInterest` JSON line per row): `O(1)` line streaming for unbounded weekly affinity history.
  5. `search-embeddings.jsonl` (1 JSON line per ready search document: `{schemaVersion,recipeId,embeddingModel,embeddingVersion,embeddingStatus,embeddingFingerprint,sourceFingerprint,embedding}`): `O(1)` line streaming for `N × 1536` float arrays (`6–10 MB+`), eliminating `N` scattered `recipes/{id}/search.index.json` files from live recipe folders and removing redundant lexical `documentText`/`searchMetadata` (which `ManagementSearchService.RestoreSidecarsAsync` already discards and rebuilds from restored recipe facts).

### 2. Atomic Directory Swap for `DATA_ROOT/sync/`

- *Choice:* `sync-to-disk` writes all 5 files inside `DATA_ROOT/sync/.pending-<guid>/`, flushes files and directory (`RecoveryDurability.FlushTree` on Linux), and swaps `DATA_ROOT/sync/` via backup-and-rename (`sync` → `sync/.previous-<guid>` or sibling `.sync-prev-<guid>`, `.sync-pending-<guid>` → `sync`, then delete `.sync-prev-<guid>`). If `sync/` is absent while `.sync-prev-<guid>` exists on startup or restore, `SyncDirectoryPublisher` rolls forward/back deterministically before reading.
- *Why:* POSIX `Directory.Move` cannot overwrite a non-empty target directory atomically in a single syscall; sibling `.sync-pending-<guid>` → `sync` swap with `.sync-prev-<guid>` recovery guarantees readers never observe a mixed generation across `household-state.json` and `weekly-plans.jsonl` and never lose the prior bundle if interrupted mid-stage.

### 3. Dirty-Checked Per-Recipe Metadata Writes & `hero-master` Retirement

- *Choice:* Extract `WriteIfChangedAtomicallyAsync(path, utf8Bytes, ct)` in `LocalRecipeStore` / `ManagementSharedHelpers`: if `File.Exists(path)` and existing file length + streamed bytes equal `utf8Bytes`, return `false` (`0` writes, `mtime` preserved); otherwise write `.pending-<guid>.tmp`, flush, and `File.Move(..., overwrite: true)`. Remove `exportedAt` from operational embedding sync records so idle nights produce deterministic bytes.
- *Hero master:* Remove `IRecipeStore.SaveHeroMasterAsync` and its call in `ImageService.ReplaceHeroImageAsync`; `hero.webp` (`LocalRecipeStore.SaveHeroImageAsync`) remains the single persisted hero image.

### 4. Packaged Read-Only `Workflows` Without `WorkflowSeeder`

- *Choice:* Add `<Link>Workflows/%(Filename)%(Extension)</Link>` to `<Content Include="src/RecipeApi/Workflows/*.yaml">` in `api/RecipeApi.csproj` so both `dotnet build` (`bin/.../Workflows`) and `dotnet publish` (`/app/Workflows`) place all 16 YAML files at `Path.Combine(AppContext.BaseDirectory, "Workflows")`. Update `WorkflowRootResolver` (`WorkflowRootResolver.cs`) to resolve `WORKFLOWS_ROOT` ?? `configuration["WorkflowsRoot"]` ?? `Path.Combine(AppContext.BaseDirectory, "Workflows")` (removing the `DataRootResolver` constructor dependency unless needed, or keeping it unused/removed cleanly). Delete `WorkflowSeeder.cs` and its call in `Program.cs`, and remove the manual `start.Environment["WorkflowsRoot"] = Path.Combine(dataRoot, "workflows")` override in `BilingualShoppingIdentityPostgresTests.ProcessRestart.cs`.

### 5. Single Bounded Dreaming Report (`reports/dreaming-latest.md`)

- *Choice:* `ManagementDreamingReportService.GenerateDreamingReportAsync` writes `DATA_ROOT/reports/.dreaming-latest.<guid>.tmp` → `File.Move` to `DATA_ROOT/reports/dreaming-latest.md`, then deletes any legacy `dreaming-????-??-??.md` files in `DATA_ROOT/reports/`.

## First Observable Slice

1. Implement `SyncBundleDirectory` + streamed codecs (`household-state.json`, `weekly-plans.jsonl`, `ingredient-categories.csv`, `weekly-household-interest.jsonl`, `search-embeddings.jsonl`) and dirty-checked `recipe.info`/`recipe.json` sync in `ManagementBackupService` and `ManagementRestoreService`.
2. Exercise an end-to-end PostgreSQL round-trip test (`ManagementBackupIntegrationTests` / `SupperDishesBackupIntegrationTests` / `HostingBackupIntegrationTests`):
   - Seed members, ready + history-retained soft-deleted recipes with embeddings, `WeeklyPlan` with `GroceryDemandEvidence`, multi-dish prepared `CalendarEvent`, `HostingOccasion` + `HostingGuestToken`, `IngredientCategory` (with multiline/comma keys), `GroceryExtraOccurrence` lineage, `SupperServing` default + overrides, `RecipeImportReport`, and `WeeklyHouseholdInterest`.
   - Pre-plant legacy root files (`weekly-plans.json`, `supper-dishes.json`, etc.), a live `recipes/{id}/search.index.json`, and `workflows/zombie.yaml`.
   - Run `sync-to-disk`, assert `DATA_ROOT/sync/` contains the 5 artifacts, assert legacy root files + live `search.index.json` + default `workflows/` are pruned, run `sync-to-disk` a second time and assert `recipes/{id}/recipe.info` & `recipe.json` `LastWriteTimeUtc` did not change, then run `sync-from-disk` into a clean DB and assert complete restoration with zero AI calls.

## State, Concurrency and Recovery

- **Database read boundary:** `ManagementBackupService.BackupAsync` continues to run inside `VotingBoundary.BeginAsync(db)` with `LOCK TABLE recipes IN EXCLUSIVE MODE` and fails closed with `RecoveryBusyException` if `RecipePhysicalDeletions` has any unfinished row.
- **Filesystem staging & crash recovery:** All 5 `sync/` files are written into `DATA_ROOT/.sync-pending-<guid>/`. If cancellation or I/O failure occurs before publication, `finally` deletes `.sync-pending-<guid>/`, leaving the existing `DATA_ROOT/sync/` (and any unmigrated legacy files) untouched. During swap (`sync` → `.sync-prev-<guid>`, `.sync-pending-<guid>` → `sync`), if a process crash leaves `.sync-prev-<guid>` with no `sync/`, the reader promotes `.sync-prev-<guid>` back to `sync/` before reading; if both `sync/` and `.sync-prev-<guid>` exist, `sync/` won the rename and `.sync-prev-<guid>` is deleted.
- **Restore error isolation:** `ManagementRestoreService.RestoreAsync` preserves existing partial-error tolerance: invalid `supperServings`, `groceryExtras`, `calendarEvents` (such as a prepared event with empty nested `dishes`), `hostingOccasions`, or malformed CSV rows increment `result.Errors` (or log and skip) without aborting member/recipe hydration, while invalid `weekly-household-interest.jsonl` throws `InvalidDataException` without partially replacing `weekly_household_interest` rows.

## Persistence and Side Effects

- **Authoritative state:** PostgreSQL remains the sole runtime source of truth for household state; `DATA_ROOT/recipes/{id}/original/*` and `hero.webp` remain the authoritative binary media store.
- **Memory & DB batching invariants:**
  - `ingredient-categories.csv` reader streams records via a buffered RFC-4180 `StreamReader` parser (handling quoted commas, `""` escapes, and embedded `\r`/`\n` without `File.ReadAllTextAsync` or `VisualBasic.TextFieldParser`) in batches of `500` rows, querying `db.IngredientCategories.Where(c => keys.Contains(c.NormalizedKey)).ToDictionaryAsync(...)` once per batch instead of `N` `FindAsync` calls.
  - `weekly-plans.jsonl`, `weekly-household-interest.jsonl`, and `search-embeddings.jsonl` read and write line-by-line over `FileStream` (`UTF-8` without BOM, `BufferSize = 16384`) so no sync file allocates a whole-file `string` on the LOH.
- **Post-publish legacy cleanup:** Executed strictly *after* `DATA_ROOT/sync/` is atomically in place:
  - Deletes the 11 retired root files in `DATA_ROOT` (`family-members.json`, `weekly-plans.json`, `calendar-events.json`, `supper-dishes.json`, `hosting-occasions.json`, `hosting-guest-tokens.json`, `ingredient-categories.csv`, `recipe-import-reports.json`, `grocery-extras.json`, `supper-servings.json`, `weekly-household-interest.json`) if present.
  - Deletes retired `recipes/{id}/search.index.json` files inside `RecipesRoot.Root` (never touching `DATA_ROOT/exports/`).
  - Deletes `DATA_ROOT/workflows/` only when `WorkflowRootResolver.Root` does not point inside `DATA_ROOT/workflows/` and only `.yaml` files exist there.

## Compatibility, Rollout and Reversal

- **Wire & UI compatibility:** Zero OpenAPI, Kiota client, or PWA changes.
- **Upgrade rollout:** On upgrade, the first nightly Dreaming run (`06:00 UTC`) or manual `POST /api/management/sync/to-disk` atomically writes `DATA_ROOT/sync/` and prunes the retired loose root files, per-recipe live `search.index.json` sidecars, dated Dreaming reports, and `DATA_ROOT/workflows/*.yaml` copies. Consistent with `docs/operations/recovery-exports.md`, `sync-from-disk` accepts only the current version's `DATA_ROOT/sync/` layout.
- **Boundary 3 isolation:** `RecipeLibraryExportService` and `RecipeLibraryImportService` continue reading and writing `DATA_ROOT/exports/<exportId>/manifest.json` (`schemaVersion: 2`), `DATA_ROOT/exports/<exportId>/ingredient-categories.csv` (using the new streaming CSV helper), and `DATA_ROOT/exports/<exportId>/recipes/{id}/search.index.json` (on import, hydrating `recipe_search_documents` directly in PostgreSQL without leaving a live `recipes/{id}/search.index.json` file behind).

## Operational Diagnosis

- `GET /api/management/status` continues reporting the latest `sync-to-disk` / `sync-from-disk` workflow result (`FilesProcessed` distinguishes `RecipesWritten` vs. `RecipesUnchangedSkipped` in the task result payload and structured logs).
- `DATA_ROOT/reports/dreaming-latest.md` records the exact generation UTC timestamp, workflow/maintenance prune counts, grocery-extra rollover, duplicate sweep, latest `sync-to-disk` status, 24h failures, and stuck workflows at a single predictable path.

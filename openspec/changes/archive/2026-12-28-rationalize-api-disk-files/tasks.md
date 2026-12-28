# Tasks

## 1. Phase 1A (Parallel Worker `sync-bundle`) — Streamed Atomic `DATA_ROOT/sync/` Bundle & Dirty-Checked Recipe Writes

**Outcome and scenarios:** Operational `sync-to-disk` atomically publishes `DATA_ROOT/sync/` (`household-state.json` with nested `dishes` and `guestTokens`, `weekly-plans.jsonl`, `ingredient-categories.csv`, `weekly-household-interest.jsonl`, and `search-embeddings.jsonl`), skips rewriting unchanged `recipes/{id}/recipe.info` and `recipes/{id}/recipe.json` files, and prunes retired root files and live `recipes/{id}/search.index.json` sidecars only after `DATA_ROOT/sync/` commits; `sync-from-disk` streams all five artifacts without whole-file `File.ReadAllTextAsync` LOH strings or N+1 category queries (`data-backup-and-recovery` `Publish operational sync bundle atomically and prune retired root artifacts`, `Append missing member identities to the member export`, `Refresh metadata while retaining existing recipe content`, `Write nonempty plan and calendar exports`, `Replace the ingredient category export`, `Merge members by exported identity`, `Merge planning files and initialize missing event weeks`, `Merge category rows and skip invalid rows`, `Replace the active report export even when empty`, `Tolerate absent or unreadable report artifacts`, `Export ready search documents as sidecars`, `Rebuild lexical search content during compatible restore`, `Qualify embedding reuse separately from lexical readiness`, `Mark missing or obsolete sidecars pending`, `Export complete aggregate history without voter data`, `Export complete grocery-extra history`, `Merge grocery-extra history by stable occurrence identity`, `Tolerate absent legacy grocery-extra artifacts`, `Export serving intent independently of recipe quantities`; `supper-dishes` `Keep dishes through backup, restore and demo reset`).
**Owners and boundaries:** Disjoint owned paths:
- `api/src/RecipeApi/Services/Management/SyncBundlePublisher.cs` (new)
- `api/src/RecipeApi/Services/Management/StreamingCsvCodec.cs` (new)
- `api/src/RecipeApi/Services/Management/ManagementBackupService.cs`
- `api/src/RecipeApi/Services/Management/ManagementRestoreService.cs` (keep `<= 512 LOC` per `debt_guard.py`)
- `api/src/RecipeApi/Services/Management/ManagementArtifactRestoreService.cs`
- `api/src/RecipeApi/Services/Management/ManagementCalendarBackupReader.cs`
- `api/src/RecipeApi/Services/Management/ManagementInterestBackupService.cs`
- `api/src/RecipeApi/Services/Management/ManagementMemberRecoveryService.cs`
- `api/src/RecipeApi/Services/Management/ManagementSearchService.cs`
- `api/src/RecipeApi/Services/Management/ManagementSharedHelpers.cs`
- `api/src/RecipeApi/Services/Management/ManagementSupperServingsBackupService.cs`
- `api/src/RecipeApi/Services/Management/RecipeLibraryExportService.cs`
- `api/src/RecipeApi/Services/Management/RecipeLibraryImportService.cs`
- `api/src/RecipeApi.Tests/Services/Management/ManagementRestoreServiceTests.cs`
- `api/src/RecipeApi.Tests/Services/ManagementServiceTests.cs`
- `api/src/RecipeApi.Tests/Integration/ApplicationClockTests.cs`
- `api/src/RecipeApi.Tests/Integration/GroceryExtraRecoveryPostgresTests.cs`
- `api/src/RecipeApi.Tests/Integration/HostingBackupIntegrationTests.cs`
- `api/src/RecipeApi.Tests/Integration/ManagementBackupIntegrationTests.cs`
- `api/src/RecipeApi.Tests/Integration/PreparedCalendarMergeTests.cs`
- `api/src/RecipeApi.Tests/Integration/RecipeLibraryExportTests.cs`
- `api/src/RecipeApi.Tests/Integration/RecoveryExportFreshnessTests.cs`
- `api/src/RecipeApi.Tests/Integration/SupperDishesBackupIntegrationTests.cs`
- `api/src/RecipeApi.Tests/Integration/SupperServingsPostgresTests.Lifecycle.cs`
- `docs/operations/recovery-exports.md`
- `docs/operations/weekly-family-interest.md`
**Dependencies and prerequisites:** None (Phase 1A runs concurrently with Phase 1B and Phase 1C; `OnlineRecoveryPostgresTests` and Boundary 3 `DATA_ROOT/exports/<exportId>/` manifest v2 behavior remain untouched).
**Acceptance boundary:** Unit/service red-green via `task test:api:unit` and live PostgreSQL round-trip parity via `task test:database` on affected backup/restore suites.

- [x] 1.1 Update `ManagementRestoreServiceTests.cs` and `ManagementServiceTests.cs` to assert atomic `DATA_ROOT/sync/` bundle creation (`household-state.json` with nested `dishes` and `guestTokens`, `weekly-plans.jsonl` preserving `groceryDemandEvidence`, `ingredient-categories.csv` with multiline/comma records, `weekly-household-interest.jsonl`, `search-embeddings.jsonl`), post-publish pruning of retired loose root files and live `recipes/{id}/search.index.json`, staging failure rollback preserving prior `sync/`, and unchanged `LastWriteTimeUtc` on repeat `sync-to-disk` for untouched `recipe.info`/`recipe.json`; run `task test:api:unit -- --filter "FullyQualifiedName~ManagementRestoreServiceTests|FullyQualifiedName~ManagementServiceTests"` and observe behavioral failures on the legacy root paths.
- [x] 1.2 Implement `SyncBundlePublisher.cs`, `StreamingCsvCodec.cs` (RFC-4180 `FileStream` reader/writer without `File.ReadAllTextAsync` or `VisualBasic.TextFieldParser`), `FileStream`/JSONL codecs, 500-key batched `IngredientCategories` upserts, dirty-checked `WriteIfChangedAtomicallyAsync` for `recipe.info`/`recipe.json`, and `RecipeLibraryImportService` direct DB search-document hydration without writing live `recipes/{id}/search.index.json` (keeping `ManagementRestoreService.cs <= 512 LOC`); rerun `task test:api:unit -- --filter "FullyQualifiedName~ManagementRestoreServiceTests|FullyQualifiedName~ManagementServiceTests|FullyQualifiedName~RecipeLibraryExportTests"` until green.
- [x] 1.3 Update the PostgreSQL backup/restore fixtures (`ApplicationClockTests.cs`, `GroceryExtraRecoveryPostgresTests.cs`, `HostingBackupIntegrationTests.cs`, `ManagementBackupIntegrationTests.cs`, `PreparedCalendarMergeTests.cs`, `RecipeLibraryExportTests.cs`, `RecoveryExportFreshnessTests.cs`, `SupperDishesBackupIntegrationTests.cs`, `SupperServingsPostgresTests.Lifecycle.cs`) and `docs/operations/recovery-exports.md` + `docs/operations/weekly-family-interest.md`; run `task test:database -- --filter "FullyQualifiedName~ManagementBackupIntegrationTests|FullyQualifiedName~SupperDishesBackupIntegrationTests|FullyQualifiedName~HostingBackupIntegrationTests|FullyQualifiedName~GroceryExtraRecoveryPostgresTests|FullyQualifiedName~PreparedCalendarMergeTests|FullyQualifiedName~RecoveryExportFreshnessTests|FullyQualifiedName~RecipeLibraryExportTests|FullyQualifiedName~ApplicationClockTests"` and confirm all pass while `OnlineRecoveryPostgresTests` remains green.

## 2. Phase 1B (Parallel Worker `workflows-and-media`) — Packaged Read-Only `Workflows/` & `hero-master` Retirement

**Outcome and scenarios:** `RecipeApi` loads all 16 packaged `.yaml` workflow definitions directly from `AppContext.BaseDirectory/Workflows` by default without copying them into `DATA_ROOT/workflows/` at startup (while honoring explicit `WORKFLOWS_ROOT` / `WorkflowsRoot` overrides), and AI hero image replacement persists only `hero.webp` without writing unserved `recipes/{id}/original/hero-master.*` files.
**Owners and boundaries:** Disjoint owned paths:
- `api/RecipeApi.csproj`
- `api/src/RecipeApi/Program.cs`
- `api/src/RecipeApi/Infrastructure/WorkflowRootResolver.cs`
- `api/src/RecipeApi/Infrastructure/WorkflowSeeder.cs` (delete)
- `api/src/RecipeApi/Infrastructure/IRecipeStore.cs`
- `api/src/RecipeApi/Infrastructure/LocalRecipeStore.cs`
- `api/src/RecipeApi/Services/Recipes/ImageService.cs`
- `api/src/RecipeApi.Tests/Infrastructure/InMemoryRecipeStore.cs`
- `api/src/RecipeApi.Tests/Infrastructure/WorkflowRootResolverTests.cs`
- `api/src/RecipeApi.Tests/Infrastructure/HeroMasterStoreTests.cs` (delete)
- `api/src/RecipeApi.Tests/Services/Recipes/ImageServiceHeroTests.cs` (new or existing `ImageService` test)
- `api/src/RecipeApi.Tests/Integration/BilingualShoppingIdentityPostgresTests.ProcessRestart.cs`
- `.agents/skills/workflow-author/SKILL.md`
**Dependencies and prerequisites:** None (Phase 1B runs concurrently with Phase 1A and Phase 1C; does not touch `api/appsettings.json` so `native-structured-logging` remains conflict-free).
**Acceptance boundary:** Unit tests (`WorkflowRootResolverTests`, `WorkflowDefinitionValidationTests`, hero replacement store assertions) and subprocess restart test (`BilingualShoppingIdentityPostgresTests`).

- [x] 2.1 Update `WorkflowRootResolverTests.cs` to expect `Path.Combine(AppContext.BaseDirectory, "Workflows")` when `WORKFLOWS_ROOT` and `WorkflowsRoot` are unset, and add a focused test asserting `ImageService.ReplaceHeroImageAsync` writes `hero.webp` and creates zero `original/hero-master.*` files; run `task test:api:unit -- --filter "FullyQualifiedName~WorkflowRootResolverTests|FullyQualifiedName~ImageService"` and observe behavioral failure.
- [x] 2.2 Add `<Link>Workflows/%(Filename)%(Extension)</Link>` for `src/RecipeApi/Workflows/*.yaml` in `api/RecipeApi.csproj`, update `WorkflowRootResolver.cs`, delete `WorkflowSeeder.cs` and its startup call in `Program.cs`, remove `SaveHeroMasterAsync` from `IRecipeStore.cs`, `LocalRecipeStore.cs`, `InMemoryRecipeStore.cs`, and `ImageService.cs` (deleting `HeroMasterStoreTests.cs`), and remove the manual `WorkflowsRoot` temp override in `BilingualShoppingIdentityPostgresTests.ProcessRestart.cs`; rerun `task test:api:unit -- --filter "FullyQualifiedName~WorkflowRootResolverTests|FullyQualifiedName~WorkflowDefinitionValidationTests|FullyQualifiedName~ImageService"` until green.
- [x] 2.3 Update `.agents/skills/workflow-author/SKILL.md` to document packaged `Workflows/*.yaml` loading without `WorkflowSeeder`, and run `task test:database -- --filter "FullyQualifiedName~BilingualShoppingIdentityPostgresTests"` to confirm subprocess restart passes without `DATA_ROOT/workflows/`.

## 3. Phase 1C (Parallel Worker `dreaming-reports`) — Bounded `reports/dreaming-latest.md` & Legacy Cleanup

**Outcome and scenarios:** Dreaming report generation atomically overwrites `DATA_ROOT/reports/dreaming-latest.md` and deletes any retired `DATA_ROOT/reports/dreaming-YYYY-MM-DD.md` files (`scheduled-maintenance` `Write a dated local maintenance report`).
**Owners and boundaries:** Disjoint owned paths:
- `api/src/RecipeApi/Services/Management/ManagementDreamingReportService.cs`
- `api/src/RecipeApi.Tests/Services/Management/ManagementDreamingReportServiceTests.cs` (new)
- `DEPLOY.md`
**Dependencies and prerequisites:** None (Phase 1C runs concurrently with Phase 1A and Phase 1B).
**Acceptance boundary:** Unit tests via `task test:api:unit` against real temporary filesystem directories.

- [x] 3.1 Add `ManagementDreamingReportServiceTests.cs` asserting `GenerateDreamingReportAsync` writes `DATA_ROOT/reports/dreaming-latest.md` atomically across consecutive calendar days and deletes pre-existing `dreaming-2026-12-26.md` / `dreaming-2026-12-27.md` files while leaving non-matching files untouched; run `task test:api:unit -- --filter "FullyQualifiedName~ManagementDreamingReportServiceTests"` and observe red failure (`dreaming-YYYY-MM-DD.md` written instead).
- [x] 3.2 Update `ManagementDreamingReportService.cs` to write via `.dreaming-latest.<guid>.tmp` → `File.Move(..., overwrite: true)` to `reports/dreaming-latest.md` and prune matching dated `dreaming-????-??-??.md` files, and update `DEPLOY.md` operational sync, workflow root, and Dreaming report references; rerun `task test:api:unit -- --filter "FullyQualifiedName~ManagementDreamingReportServiceTests|FullyQualifiedName~GenerateDreamingReport"` until green.

## 4. Phase 2 — Final Integration and Verification

- [x] 4.1 Integrate Phase 1A–1C edits, run `task agent:boundaries`, `task spec:check -- rationalize-api-disk-files --type change`, `task prepare -- <all-changed-paths>`, `task test:database`, review the complete `git status --short` and `git diff` scope (confirming zero unintended contract/UI changes and `ManagementRestoreService.cs <= 512 LOC`), and run single lead `task verify -- <all-changed-paths>`, recording actual statuses and `record_path`.

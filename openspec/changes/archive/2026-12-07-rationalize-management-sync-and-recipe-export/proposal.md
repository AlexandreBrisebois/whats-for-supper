# Proposal

## Why

Management endpoints and workflows in What's For Supper currently overlap in naming and responsibility:

- `POST /api/management/backup` (`db-backup`) and `POST /api/management/seed` (`db-restore`) are operational in-place disk syncs between PostgreSQL and `DATA_ROOT` that live with the evolving app, yet their names collide with true full-fidelity point-in-time recovery (`api/management/recovery/*` and Demo snapshots).
- `POST /api/management/disaster-recovery` (`db-disaster-recovery`) is named as full disaster recovery, but in source (`api/src/RecipeApi/Services/Management/ManagementMemberRecoveryService.cs`) it only scans `recipes/` for missing `AddedBy` IDs and appends `"Recovered Member xxxx"` placeholders to `family-members.json`.
- Operators wanting to gift or migrate a clean, scrubbed recipe library (200+ recipes) to a brand-new household with minimal AI calls have no workflow-backed disconnected export/import path: `POST /api/recipes/imports/bulk` runs expensive AI extraction/image generation, single-recipe share bundles (`api/src/RecipeApi/Services/Recipes/RecipeShareBundleService.cs`) drop `IsVegetarian`, PDFs, `ingredient-categories.csv`, and search embeddings, and copying in-place `DATA_ROOT` leaks household history/ratings/notes and creates placeholder members.

## Outcome and Scope

Establish a clear, non-overlapping management surface across four distinct concerns:

1. **Operational Disk Sync** (`sync/to-disk` & `sync/from-disk`): in-place sync between PostgreSQL and `DATA_ROOT` that evolves with the app and runs nightly in Dreaming.
2. **Disconnected Recipe Export & Import** (`recipes/export` & `recipes/import`): workflow-backed creation and ingestion of a clean, scrubbed, disconnected recipe bundle in `DATA_ROOT/exports/<exportId>/` with explicit controls for embeddings and notes so a new household can import a library with zero (or embedding-only) AI calls.
3. **Full-Fidelity Point-in-Time Snapshots & Recovery** (`api/management/recovery/*`, `demo-capture`, `demo-restore`): retained as the authoritative full-fidelity snapshot mechanism for Demo Mode and App Administrators.
4. **AI Capture / Extraction** (`api/recipes/*`): unchanged and clearly distinct from disk sync and disconnected recipe import.

**Exclusions:**

- No changes to full-fidelity snapshot/recovery (`api/management/recovery/*`) or Demo Mode snapshot semantics (`demo-capture`, `demo-restore`).
- No changes to single-recipe HTTP share bundles (`GET /api/recipes/{id}/share-bundle`, `POST /api/recipes/import-bundle`) or AI extraction workflows (`recipe-import`, `url-import`, `goto-synthesis`).
- No browser ZIP upload/download UI in this increment; export and import operate via authenticated API endpoints triggering background workflows against `DATA_ROOT/exports/<exportId>/`.

## What Changes

- **BREAKING** Retire `POST /api/management/disaster-recovery`, the `db-disaster-recovery` workflow (`api/src/RecipeApi/Workflows/db-disaster-recovery.yaml`), and the `DisasterRecovery` workflow processor/handler.
- **BREAKING** Rename operational in-place disk sync routes and workflows:
  - `POST /api/management/backup` (`db-backup`) → `POST /api/management/sync/to-disk` (`sync-to-disk`)
  - `POST /api/management/seed` (`db-restore`) → `POST /api/management/sync/from-disk` (`sync-from-disk`)
- Update Dreaming (`api/src/RecipeApi/Workflows/dreaming.yaml`) and Dreaming report generation to launch and report on `sync-to-disk` instead of `db-backup`.
- Add disconnected recipe export and import endpoints and workflows:
  - `POST /api/management/recipes/export` (`recipes-export` workflow): exports ready, non-deleted recipes, media, `ingredient-categories.csv`, a `manifest.json`, and optionally `search.index.json` sidecars into `DATA_ROOT/exports/<exportId>/`, scrubbing personal household fields (`addedBy`, `rating`, `lastCookedDate`, `cookedSuppressed`, `rotationHumanOff`, and by default `notes`).
  - `POST /api/management/recipes/import` (`recipes-import` workflow): validates `manifest.json` from `DATA_ROOT/exports/<exportId>/`, copies media/files into `DATA_ROOT/recipes/`, merges `ingredient-categories.csv`, hydrates ready recipes without creating ghost family members (optional `attributedMemberId`), and either rehydrates compatible `search.index.json` embeddings (0 AI calls) or marks search documents `pending` and enqueues `search-reconciliation` when embeddings were omitted or recomputation is requested.
- Update `GET /api/management/status` to select the newest created instance across `sync-to-disk`, `sync-from-disk`, `recipes-export`, `recipes-import`, `demo-capture`, and `demo-restore`.
- Protect `sync-from-disk` and `recipes-import` (and their routes) with `[DemoManagementAction]` / Demo workflow guards, replacing the retired `db-restore` and `db-disaster-recovery` entries.

## Capabilities

### New Capabilities

- `recipe-library-export`: Disconnected, scrubbed recipe library export and import workflows under `DATA_ROOT/exports/<exportId>/` with explicit embedding reuse or recomputation controls.

### Modified Capabilities

- `data-backup-and-recovery`: Rename operational in-place sync endpoints/workflows to `sync/to-disk` (`sync-to-disk`) and `sync/from-disk` (`sync-from-disk`), retire `disaster-recovery` (`db-disaster-recovery`), and update `GET /api/management/status` workflow selection.
- `scheduled-maintenance`: Update Dreaming's nightly disk-sync launch and report status lookup from `db-backup` to `sync-to-disk`.

## Impact

- **OpenAPI & generated client**: `specs/openapi.yaml` (and modular `specs/openapi/` if applicable), regenerated Kiota client under `pwa/src/lib/api/generated/`. Confirmed via codebase scan that `pwa/src/` has no hand-written callers of `/api/management/backup`, `/api/management/seed`, or `/api/management/disaster-recovery`.
- **API controllers & workflows**: `api/src/RecipeApi/Controllers/ManagementController.cs`, `api/src/RecipeApi/Controllers/WorkflowController.cs`, `api/src/RecipeApi/Program.cs`, `api/src/RecipeApi/Workflows/` (`sync-to-disk.yaml`, `sync-from-disk.yaml`, `recipes-export.yaml`, `recipes-import.yaml`, `dreaming.yaml`, removal of `db-backup.yaml`, `db-restore.yaml`, `db-disaster-recovery.yaml`).
- **Services**: `api/src/RecipeApi/Services/Management/`, `api/src/RecipeApi/Services/Processors/ManagementProcessor.cs`.
- **Tests & tooling**: `api/src/RecipeApi.Tests/` (including `DemoManagementAccessTests.cs` and management/backup/restore/dreaming tests), `api/src/RestClient/04-management.rest`, `scripts/agent/pdf-acceptance/acceptance-selftest.cjs`.
- **Documentation**: `DEPLOY.md`, `docs/operations/recovery-exports.md`, `docs/operations/exact-recovery.md`.

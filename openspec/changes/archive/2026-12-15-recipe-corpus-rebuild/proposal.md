# Proposal

## Why

Schema.org Recipe v3 (`content_schema_version = 3`) introduced strict JSON-LD documents on disk (`HowToSupply`, `HowToTool`, `HowToSection -> HowToStep -> HowToDirection`) and removed the legacy `RecipeFormatMigrator` / `recipe-format-migration` workflow. However, there is currently no built-in, repeatable workflow in the application to either upgrade an existing v2 environment (`content_schema_version = 2`) to v3 in-place or rebuild an empty PostgreSQL database from raw `original/*` disk materials (`0..N.jpg`, `source.pdf`, `content.html`) and existing synthesized `recipe.json` files during disaster recovery.

## Outcome and Scope

An operator can trigger a resumable, idempotent corpus rebuild workflow via API (`POST /api/management/recipes/rebuild`), inspect live progress (`GET /api/management/recipes/rebuild/status`), or invoke `task recipes:upgrade` / `task recipes:rebuild` to:

1. **Upgrade (`mode: "upgrade"`):** Upgrade all active v2 recipes in PostgreSQL to Schema.org Recipe v3 while preserving `recipes.id` UUIDs, protected user edits (ingredients, `servings`, edited steps), existing `hero.webp` (unless `regenerateHero: true`), household metadata/history, and read-only `original/*` assets.
2. **Disaster-Recovery Rebuild (`mode: "rebuild"`):** Scan `data/app/recipes/<guid>/` on disk (hydrating `recipe.info` when present or reconstructing a minimal stub from `original/*` when absent, ignoring non-GUID folders), perform a zero-AI fast path when valid v3 `recipe.json` already exists and `force: false`, and otherwise cleanly re-extract/re-hydrate every recipe from raw `original/*` (or upgrade synthesized / empty-source fallback recipes from existing `recipe.json` text) and regenerate missing `hero.webp` images.

**Non-goals / Exclusions:**

- No PWA Settings UI panel or elevated-PIN frontend flow (operator-only API, YAML workflows, REST examples, and `task` shortcuts).
- No mutation or deletion of read-only `data/app/recipes/*/original/*` files.
- No changes to the online exact recovery snapshot format (`RecoverySnapshotService`).

## What Changes

- Add two-tier YAML workflows: `api/src/RecipeApi/Workflows/recipe-corpus-rebuild.yaml` (cursor-batched coordinator) and `api/src/RecipeApi/Workflows/recipe-rebuild.yaml` (per-recipe pipeline).
- Add `POST /api/management/recipes/rebuild` and `GET /api/management/recipes/rebuild/status` on `ManagementController`, protected by Hearth Secret household access and blocked in Demo Mode (`[DemoManagementAction]`, `[DemoAiAction]`).
- Add explicit `rebuildMode` (`"upgrade-v3"` | `"force-rebuild"`) support to `ExtractRecipeProcessor` and `SynthesizeRecipeProcessor` so bulk upgrades and disaster-recovery rebuilds bypass replay-skip guards without creating synthetic `RecipeImportReport` rows, routing `"upgrade-v3"` through `StructuredRecipeRepairPlanner` + `StructuredRecipeV3RepairBindings` to preserve protected user edits.
- Add `RecipeCorpusRebuildService` and `CorpusRebuildCoordinatorProcessor` to discover DB/disk targets, reconstruct missing `recipe.info` stubs from GUID + `original/*`, execute the zero-AI v3 fast path when `force: false`, optionally trigger `sync-to-disk` on completion, and project live corpus rebuild status.
- Update OpenAPI contracts (`specs/openapi/paths/management.yaml`, `specs/openapi/schemas/management.yaml`, `specs/openapi.yaml`), regenerate the Kiota TypeScript client, add `task recipes:upgrade` and `task recipes:rebuild` in `scripts/agent/taskfiles/ops.yml`, and add REST examples in `api/src/RestClient/07-workflow.rest`.

## Capabilities

### New Capabilities

- None.

### Modified Capabilities

- `data-backup-and-recovery`: Add operator-triggered corpus v3 upgrade (`mode: "upgrade"`) and bare-metal disaster-recovery rebuild from disk (`mode: "rebuild"`), status projection, stub reconstruction when `recipe.info` is absent, zero-AI v3 fast path, and optional `syncToDisk` convergence.
- `background-processing`: Add cursor-paginated `recipe-corpus-rebuild` batch orchestration and per-recipe `recipe-rebuild` DAG execution with explicit `rebuildMode` support under `WorkflowWorker` throttles.
- `demo-household`: Block `POST /api/management/recipes/rebuild` in Demo Mode and register the new coordinator/upgrade processors in `ManagementProcessorNames` and `DemoBypassProcessorNames`.

## Impact

- **Contracts & Clients:** `specs/openapi/paths/management.yaml`, `specs/openapi/schemas/management.yaml`, `specs/openapi.yaml`, `pwa/src/lib/api/generated/`.
- **API & Workflows:** `api/src/RecipeApi/Workflows/recipe-corpus-rebuild.yaml`, `api/src/RecipeApi/Workflows/recipe-rebuild.yaml`, `api/src/RecipeApi/Controllers/ManagementController.cs`, `api/src/RecipeApi/Services/Management/RecipeCorpusRebuildService.cs`, `api/src/RecipeApi/Services/Processors/CorpusRebuildCoordinatorProcessor.cs`, `api/src/RecipeApi/Services/Agents/ExtractRecipeProcessor.cs`, `api/src/RecipeApi/Services/Agents/SynthesizeRecipeProcessor.cs`, `api/src/RecipeApi/Infrastructure/DependencyInjection/WorkflowServiceCollectionExtensions.cs`.
- **Tooling & Docs:** `scripts/agent/taskfiles/ops.yml`, `api/src/RestClient/07-workflow.rest`.

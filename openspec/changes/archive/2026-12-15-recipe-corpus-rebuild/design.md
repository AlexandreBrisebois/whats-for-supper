# Design

## Context and Existing Ownership

- **Corpus Upgrade & DR Gap:** Schema.org Recipe v3 (`content_schema_version = 3`) retired `RecipeFormatMigrator` / `recipe-format-migration.yaml`. Existing v2 recipes remain readable (`content_schema_version IN (2, 3)`), but there is no built-in workflow to either upgrade v2 recipes to v3 in-place or rebuild an empty PostgreSQL database from raw `data/app/recipes/<guid>/original/*` disk materials.
- **Reusable Owners:**
  - `api/src/RecipeApi/Workflows/recipe-categorization-backfill.yaml` and `api/src/RecipeApi/Services/Processors/BackfillRecipeCategorizationProcessor.cs`: established cursor-paginated batch fan-out pattern (`cursor?`, `force?`, `BatchSize`).
  - `api/src/RecipeApi/Workflows/recipe-import.yaml`: established per-recipe DAG (`ConvertPdf` -> `ExtractRecipe` -> `GenerateHero` -> `SyncRecipe` -> `CategorizeIngredients` -> `CategorizeRecipe` -> `RecipeReady` -> `QueueRecipeSearchIndex`).
  - `api/src/RecipeApi/Services/Agents/ExtractRecipeProcessor.cs` and `SynthesizeRecipeProcessor.cs`: 2-pass extraction/synthesis processors that currently skip replay when `StructuredContent != null` unless a `RecipeImportReport` is in `Reimporting` status.
  - `api/src/RecipeApi/Services/StructuredContent/StructuredRecipeRepairPlanner.cs` and `StructuredRecipeV3RepairBindings.cs`: merge fresh v3 extractions while preserving protected user edits (`Provenance.Origin != "source"` / protected fields), manual `servings`, and edited steps.
  - `api/src/RecipeApi/Services/Agents/RecipeHeroAgent.cs`: already honors `force` (`false` skips when `hero.webp` exists; `true` regenerates).
  - `api/src/RecipeApi/Services/Management/ManagementSeedService.cs`: deterministic zero-AI hydration from valid `recipe.info` + `recipe.json`.
  - `api/src/RecipeApi/Controllers/ManagementController.cs` and `api/src/RecipeApi/Infrastructure/DependencyInjection/WorkflowServiceCollectionExtensions.cs`: Hearth Secret management endpoints, `[DemoManagementAction]` / `[DemoAiAction]` guards, `ManagementProcessorNames`, and `DemoBypassProcessorNames`.

## Decisions and Tradeoffs

### 1. Trigger Surface: API + YAML Workflows + `task` Shortcuts (No PWA UI)

- **Chosen:** Expose `POST /api/management/recipes/rebuild` and `GET /api/management/recipes/rebuild/status` on `ManagementController`, backed by `recipe-corpus-rebuild.yaml` and `recipe-rebuild.yaml`, plus `task recipes:upgrade` and `task recipes:rebuild` in `scripts/agent/taskfiles/ops.yml` and examples in `api/src/RestClient/07-workflow.rest`.
- **Alternative:** Add an elevated-PIN Settings UI panel in `pwa/`. Rejected to avoid accidental household triggers that consume Gemini quota and because existing corpus operations (`sync/to-disk`, `sync/from-disk`, `backfill-search`) are operator API/workflow actions.

### 2. Edit Preservation in `mode: "upgrade"` vs. Clean Extraction in `mode: "rebuild"`

- **Chosen:**
  - `mode: "upgrade"` passes `rebuildMode: "upgrade-v3"` to `recipe-rebuild`, routing `ExtractRecipeProcessor` through `StructuredRecipeRepairPlanner` + `StructuredRecipeV3RepairBindings` so protected ingredient edits, manual `servings`, and manually edited steps are preserved while untouched ingredients/steps gain v3 bindings.
  - `mode: "rebuild"` passes `rebuildMode: "force-rebuild"` for clean extraction from `original/*` (and upgrades `is_synthesized = true` or empty-source fallback recipes from existing `recipe.json` text via Pass 1C + Pass 2).
- **Alternative:** Always overwrite with clean re-extraction in both modes. Rejected because it would discard intentional household corrections made in v2.

### 3. Bare-Metal Disk Discovery & Stub Reconstruction in `mode: "rebuild"`

- **Chosen:** `RecipeCorpusRebuildService` scans `data/app/recipes/` for valid GUID directory names (ignoring non-GUID directories such as `.recovery-generations`).
  - When `recipe.info` exists, it hydrates household metadata (`addedBy`, `rating`, `notes`, `sourceUrl`, `isDiscoverable`, `isSynthesized`, `lastCookedDate`, `finishedDishIndex`, rotation).
  - When `recipe.info` is missing, it creates a stub row using the folder GUID, `is_synthesized = false`, `is_discoverable = true`, and `image_count` inferred from `original/*.jpg`.
  - **Zero-AI fast path:** When `mode: "rebuild"` and `force: false`, any folder with a valid Schema.org v3 `recipe.json` hydrates deterministically (reusing `ManagementSeedService` / `SchemaOrgRecipeDocumentReader.ReadV3`) with zero AI calls.
- **Alternative:** Require `recipe.info` to exist and skip bare `original/*` directories. Rejected because disaster recovery from raw images/PDFs/HTML must still succeed if `recipe.info` was lost.

## First Observable Slice

1. **Contract + Workflows:** Add `POST /api/management/recipes/rebuild` and `GET /api/management/recipes/rebuild/status` to `specs/openapi/paths/management.yaml` and `specs/openapi/schemas/management.yaml`, bundle `specs/openapi.yaml`, regenerate the Kiota client, and author `recipe-corpus-rebuild.yaml` + `recipe-rebuild.yaml`, verified by `WorkflowDefinitionValidationTests`.
2. **Processor `rebuildMode`:** Extend `ExtractRecipeProcessor` and `SynthesizeRecipeProcessor` to accept `rebuildMode` (`"upgrade-v3"` | `"force-rebuild"`) without synthetic `RecipeImportReport` rows, verified with `IChatClient` test doubles.
3. **Coordinator + Discovery + Endpoints:** Implement `RecipeCorpusRebuildService`, `CorpusRebuildCoordinatorProcessor`, `ManagementController` endpoints, Demo Mode registrations, and `ops.yml` tasks, verified against real PostgreSQL (`task test:database`) and `task test:api`.

## State, Concurrency and Recovery

- **Idempotency & Resume:** `content_schema_version = 3` is committed only after strict Boundary 1 / v3 validation succeeds. Re-running `mode: "upgrade"` or `mode: "rebuild"` with `force: false` skips already-current v3 ready recipes and resumes only remaining/failed recipes.
- **Throttling:** Per-recipe `recipe-rebuild` instances share `WorkflowWorker`'s existing `ExtractRecipe`, `GenerateHero`, and `SyncRecipe` semaphores, preventing Gemini or DB pool saturation.
- **Demo Mode:** `POST /api/management/recipes/rebuild` carries `[DemoManagementAction]` and `[DemoAiAction]`. `CorpusRebuildCoordinatorProcessor` is registered as a standard scoped `IWorkflowProcessor` and calls `DemoModeOptions.EnsureManagementAvailable()` directly (matching `ManagementRestoreService` and `RecipeHeroAgent`), leaving `ManagementProcessorNames` strictly for `ManagementProcessor` and `DemoBypassProcessorNames` at its five existing AI processors (which already cover `ExtractRecipe` and `SynthesizeRecipe`).

## Persistence and Side Effects

- **Sacred `original/*`:** All source files under `data/app/recipes/*/original/*` (`0..N.jpg`, `source.pdf`, `content.html`) are strictly read-only.
- **History & Identity Preservation:** `recipes.id` UUIDs and relational history (`calendar_events`, `supper_dishes`, `recipe_votes`, `weekly_household_interest`) are never replaced during `upgrade` or `rebuild`.
- **Optional Disk Convergence:** When `syncToDisk: true`, the final coordinator batch enqueues `sync-to-disk` after queuing the last batch so on-disk `recipe.json` / `recipe.info` reflect the updated v3 database state.

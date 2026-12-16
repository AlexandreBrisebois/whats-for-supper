# Tasks

## 1. OpenAPI Contract, Generated Client, and Workflow Definitions

**Outcome and scenarios:** Define `POST /api/management/recipes/rebuild` and `GET /api/management/recipes/rebuild/status` in OpenAPI, regenerate the Kiota client, and bundle `recipe-corpus-rebuild.yaml` + `recipe-rebuild.yaml` (`background-processing` DAG + `data-backup-and-recovery` acceptance/status).
**Owners and boundaries:** `specs/openapi/paths/management.yaml`, `specs/openapi/schemas/management.yaml`, `specs/openapi.yaml`, `pwa/src/lib/api/generated/`, `api/src/RecipeApi/Workflows/recipe-corpus-rebuild.yaml`, `api/src/RecipeApi/Workflows/recipe-rebuild.yaml`.
**Dependencies and prerequisites:** Approved `recipe-corpus-rebuild` proposal, specs, and design.
**Acceptance boundary:** OpenAPI bundle/client sync (`task gen:client`, `task typecheck`) and `WorkflowDefinitionValidationTests`.

- [x] 1.1 Red: Add `WorkflowDefinitionValidationTests` assertions covering `recipe-corpus-rebuild` and `recipe-rebuild` parameter schemas and DAG dependencies; run `task test:api -- --filter WorkflowDefinitionValidationTests` and observe expected failure.
- [x] 1.2 Green: Add `POST /api/management/recipes/rebuild` and `GET /api/management/recipes/rebuild/status` (request/response schemas, `403` Demo Mode error) to `specs/openapi/paths/management.yaml` and `specs/openapi/schemas/management.yaml`; run `task gen:client` and `task typecheck`. Author `api/src/RecipeApi/Workflows/recipe-corpus-rebuild.yaml` and `api/src/RecipeApi/Workflows/recipe-rebuild.yaml`.
- [x] 1.3 Verify: Run `task test:api -- --filter WorkflowDefinitionValidationTests` and `task agent:boundaries` and confirm green.

## 2. Explicit `rebuildMode` in Extraction and Synthesized-Text Upgrade Processors

**Outcome and scenarios:** Enable `ExtractRecipeProcessor` and `SynthesizeRecipeProcessor` to execute `"upgrade-v3"` (preserving protected edits via `StructuredRecipeRepairPlanner` + `StructuredRecipeV3RepairBindings`) and `"force-rebuild"` (clean extraction / synthesized-text Pass 1C + Pass 2 upgrade) without synthetic `RecipeImportReport` rows (`data-backup-and-recovery`, `background-processing`).
**Owners and boundaries:** `api/src/RecipeApi/Services/Agents/ExtractRecipeProcessor.cs`, `api/src/RecipeApi/Services/Agents/SynthesizeRecipeProcessor.cs`, `api/src/RecipeApi/Services/Agents/RecipeHeroAgent.cs`, `api/src/RecipeApi.Tests/`.
**Dependencies and prerequisites:** Slice 1 complete.
**Acceptance boundary:** Unit/API tests with `IChatClient` test doubles at the Gemini boundary.

- [x] 2.1 Red: Add tests covering `ExtractRecipeProcessor` with `rebuildMode: "upgrade-v3"` (preserving protected ingredient edits, manual `servings`, edited steps, and `recipes.id`), `rebuildMode: "force-rebuild"` (clean v3 extraction), and `SynthesizeRecipeProcessor` upgrading `is_synthesized = true` / empty-HTML fallback recipes from existing `recipe.json` text; run `task test:api:unit` and observe expected failures.
- [x] 2.2 Green: Implement `rebuildMode` handling in `ExtractRecipeProcessor.cs` and `SynthesizeRecipeProcessor.cs` (skipping replay-skip when `rebuildMode` is set, routing `"upgrade-v3"` through `StructuredRecipeRepairPlanner`, and keeping `original/*` read-only).
- [x] 2.3 Verify: Run `task test:api:unit` and `task test:api` and confirm all extraction/upgrade tests pass.

## 3. Bare-Metal Disk Discovery, Stub Reconstruction, and Cursor Coordinator

**Outcome and scenarios:** Implement `RecipeCorpusRebuildService` and `CorpusRebuildCoordinatorProcessor` supporting `mode: "upgrade"` and `mode: "rebuild"` (GUID directory scan, non-GUID exclusion, `recipe.info` hydration or stub reconstruction from `original/*`, zero-AI v3 fast path when `force: false`, cursor chaining, optional `syncToDisk`, and live status counts).
**Owners and boundaries:** `api/src/RecipeApi/Services/Management/RecipeCorpusRebuildService.cs`, `api/src/RecipeApi/Services/Processors/CorpusRebuildCoordinatorProcessor.cs`, `api/src/RecipeApi/Infrastructure/DependencyInjection/WorkflowServiceCollectionExtensions.cs`, `api/src/RecipeApi.Tests/Integration/`.
**Dependencies and prerequisites:** Slice 2 complete.
**Acceptance boundary:** Real PostgreSQL integration tests (`task test:database`) exercising empty-DB bare-metal rebuild, missing `recipe.info` stub creation, zero-AI v3 fast path, and `mode: "upgrade"` idempotency.

- [x] 3.1 Red: Add PostgreSQL integration tests for `mode: "upgrade"` (cursor pagination, skipping `content_schema_version = 3` when `force: false`, preserving household history) and `mode: "rebuild"` (bare-metal empty DB with `recipe.info` present, `recipe.info` missing, valid v3 zero-AI fast path, and ignoring `.recovery-generations`); run `task test:database -- --filter CorpusRebuild` and observe expected failures.
- [x] 3.2 Green: Implement `RecipeCorpusRebuildService.cs` and `CorpusRebuildCoordinatorProcessor.cs`, register them in `WorkflowServiceCollectionExtensions.cs`, and wire `syncToDisk` on final batch completion.
- [x] 3.3 Verify: Run `task test:database -- --filter CorpusRebuild` and confirm all PostgreSQL integration tests pass.

## 4. Management Endpoints, Demo Mode Guards, Task Shortcuts, and REST Examples

**Outcome and scenarios:** Expose `POST /api/management/recipes/rebuild` and `GET /api/management/recipes/rebuild/status` on `ManagementController`, enforce Demo Mode guards (`demo-household`), and add `task recipes:upgrade` / `task recipes:rebuild` and REST client examples.
**Owners and boundaries:** `api/src/RecipeApi/Controllers/ManagementController.cs`, `api/src/RecipeApi/Infrastructure/DependencyInjection/WorkflowServiceCollectionExtensions.cs`, `scripts/agent/taskfiles/ops.yml`, `api/src/RestClient/07-workflow.rest`, `api/src/RecipeApi.Tests/Integration/`.
**Dependencies and prerequisites:** Slice 3 complete.
**Acceptance boundary:** Integration tests for Hearth Secret auth, `202 Accepted` + status projection, and `403 Forbidden` in Demo Mode (`task test:api`, `task test:database`).

- [x] 4.1 Red: Add integration tests for `POST /api/management/recipes/rebuild` (`202 Accepted`), `GET /api/management/recipes/rebuild/status` (`200 OK`), and Demo Mode `403 Forbidden` rejection plus `CorpusRebuildCoordinatorProcessor` `DemoModeOptions.EnsureManagementAvailable()` enforcement; run `task test:api -- --filter CorpusRebuild` and observe expected failures.
- [x] 4.2 Green: Add the endpoints to `ManagementController.cs` with `[DemoManagementAction]` and `[DemoAiAction]`, enforce `DemoModeOptions.EnsureManagementAvailable()` in `CorpusRebuildCoordinatorProcessor.cs` (leaving `ManagementProcessorNames` and `DemoBypassProcessorNames` unchanged), add `recipes:upgrade` and `recipes:rebuild` tasks to `scripts/agent/taskfiles/ops.yml`, and document the endpoints in `api/src/RestClient/07-workflow.rest`.
- [x] 4.3 Verify: Run `task test:api`, `task test:database`, `task lint`, and `task agent:boundaries`.

## 5. Final Integration and Verification

- [x] 5.1 Reconcile all scenario acceptance against `openspec/changes/recipe-corpus-rebuild/specs/**/*.md`, run `task prepare -- <changed-paths>`, review the complete diff, and run `task verify -- <changed-paths>` (plus `task check:push`). Record actual statuses and `record_path`.

> **Verification Summary:**
>
> - `openspec validate recipe-corpus-rebuild --strict`: passed (`Change 'recipe-corpus-rebuild' is valid`).
> - `task gen:client && task typecheck`: passed (`specs/openapi.yaml` bundled: 215 schemas, 107 paths; `tsc --noEmit` clean).
> - `task agent:boundaries`: passed.
> - `task lint`: passed (`dotnet format --verify-no-changes` on `RecipeApi.csproj` and `RecipeApi.Tests.csproj`, `eslint`, `knip`, `ruff`, `vulture`).
> - `task test:api -- --filter "WorkflowDefinitionValidationTests|ExtractRecipeProcessorTests|SynthesizeRecipeRebuildTests"`: 14/14 passed, 0 skipped.
> - `task test:database -- --filter CorpusRebuild`: 4/4 PostgreSQL tests passed, 0 skipped (`record_path=.task/database-tests/runs/c285446a109a4569b544e08b25588871/result.json`).

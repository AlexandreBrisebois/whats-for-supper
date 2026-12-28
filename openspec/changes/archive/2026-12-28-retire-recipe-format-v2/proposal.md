# Proposal

## Why

`schema-org-recipe-v3` established strict Boundary 1 `https://schema.org/Recipe` v3 (`contentSchemaVersion: 3`), upgraded all `282/282` local household recipes in-place with deterministic UUIDv5 identities, and deleted the earlier v1-to-v2 `recipe-format-migration` workflow. Transitional dual-version (`contentSchemaVersion: 2..3`) readers, v2 step-binding projection code (`whole`, `absolute`, `perItem`, `allocationGroup`), the corpus `mode: "upgrade"` (`upgrade-v3`) path, `v2Remaining` status fields, and `contentSchemaVersion: 2` fixtures still remain across PostgreSQL DDL, the API, OpenAPI contracts, the PWA, E2E mocks, and OpenSpec specifications—adding maintenance risk and allowing tests or agents to drift back to retired v2 behavior.

## Outcome and Scope

Retire `contentSchemaVersion: 2` completely across specifications, OpenAPI contracts, API, PWA, E2E mocks, and PostgreSQL storage once every deployed household install confirms `v2Remaining: 0` with a fresh v3 snapshot, while closing two carry-over format-cleanup items: Playwright mock `PATCH /api/recipes/{id}` `409 upgradeRequired` parity and proving/removing `BackfillFinishedDishIndicesAsync` during restore.

### Resolved Decisions

- **D1 (Upgrade retirement gate):** Delete `mode: "upgrade"` (`upgrade-v3`) and tighten PostgreSQL `content_schema_version = 3` only after Beta (and any other non-local install) confirms `v2Remaining: 0, failed: 0` and captures a fresh v3 snapshot (operator pre-flight Slice 0). Retain bare-metal `mode: "rebuild"` (`task recipes:rebuild`) for disaster recovery from `recipe.info` / `original/*`.
- **D2 (`PATCH /api/recipes/{id}` `409 upgradeRequired`):** Keep the backend `409` guard for retired raw fields (`ingredients`, `recipeInstructions`) and align `pwa/e2e/mock-api/routes/recipes/crud.ts` so mocks reject them everywhere, not only inside specific scenarios.
- **D3 (`BackfillFinishedDishIndicesAsync`):** Prove via TDD that an unfinished recipe's chosen `finishedDishIndex` survives merge restore (including when skipped by seed) before removing `BackfillFinishedDishIndicesAsync` and `SeedResult.FinishedDishIndicesBackfilled`; keep it if the test fails without it.
- **D4 (Corpus rebuild status & historical v1-to-v2 `"convert"` receipts):** Simplify `CorpusRebuildRequest.mode` to `[rebuild]` (default `rebuild`), remove `v2Remaining` from `CorpusRebuildStatusResponse`, and retire v1-to-v2 `ConvertLines`/`BindSupplies`/`ConvertInstructions` + `"convert"` replay fixtures once Beta snapshot check confirms zero v2 `"convert"` rows in `structured_recipe_operations` (retaining `ValidateExtractionOrSynthesisHistory` `2 or 3` tolerance only if historical `workflow_tasks` logs still carry `2`).

### Consequential Exclusions (Active v3 Infrastructure Named `"2"` / `"2.0"` — Do NOT Retire)

- **Boundary 3 Portability Formats:** Library export `manifest.json` `schemaVersion: 2` (`RecipeLibraryExportService.CurrentManifestSchemaVersion = 2`) and `.txt` (`text/plain`) `wfs-share` `version: "2.0"` (`RecipeShareBundleVersion = "2.0"`) are the active Schema.org Recipe v3 Zero-PII / Zero-AI portable formats.
- **Vocabulary Operation Receipts:** `StructuredRecipeVocabularyHistory` (`OriginalRequestV2`, `StructuredResultV2`, `IsV2`, `CreateV2`, `ReplayV2`, `ValidateOriginalOperationV2`) and `StructuredRecipeEditPlanner.PrepareEditV2` are actively written by v3 structured edits.
- **Tolerant Line Helpers:** `SchemaOrgRecipeMapper.ParseTolerantIngredientLine` and `NormalizeTolerantUnit` are called by v3 `SchemaOrgRecipeDocumentReader` and `SchemaOrgStepDirectionAssembler` and must be retained.
- **Bare-metal disaster recovery & unrelated workflows:** `mode: "rebuild"` (`task recipes:rebuild`), `recipe-categorization-backfill`, `vegetarian-classification-backfill`, `compatibility.sql` idempotent upgrades, and optional missing restore files remain intact.

## What Changes

- **BREAKING (OpenAPI & Management API):** Tighten `RecipeDto.contentSchemaVersion` from `2..3` to `3` (nullable while capture is unready); restrict `CorpusRebuildRequest.mode` to `[rebuild]` (default `rebuild`); remove `v2Remaining` from `CorpusRebuildStatusResponse`; remove `task recipes:upgrade` and REST block `C6`.
- **BREAKING (Storage & Persistence):** Tighten PostgreSQL `recipes.content_schema_version` default to `3` and `CHECK (content_schema_version = 3)` across `api/database/schema.d/010-core.sql`, `api/database/compatibility.d/140-schema-org-v3.sql`, `Recipe.cs`, and `RecipeConfigurations.cs`.
- **Backend v2 removal:** Remove `IsV3Document` sniffing, v2 `FromSchemaOrg` fallback, dead `PortableRecipeEnvelopeReader` v2 fallback, `CookingStepAllocationGroupResolver.cs`, v2 step-binding roles (`whole`, `absolute`, `perItem`, `allocationGroup`), `"upgrade-v3"` workflow mode, and legacy v1-to-v2 `"convert"` replay helpers/fixtures.
- **Restore carry-over:** Add TDD coverage for unfinished-recipe `finishedDishIndex` merge restore and remove `BackfillFinishedDishIndicesAsync` if redundant.
- **PWA & E2E mock alignment:** Narrow `CooksMode` and `RecipeDetail` runtime checks to `contentSchemaVersion === 3`; enforce `409 upgradeRequired` on `PATCH /api/recipes/{id}` for retired `ingredients`/`recipeInstructions` in `pwa/e2e/mock-api/routes/recipes/crud.ts`; strip v2 roles/allocation-group branches and `v2Remaining` from `pwa/e2e/mock-api/`; upgrade E2E and Vitest fixtures to `contentSchemaVersion: 3`.

## Capabilities

### New Capabilities

<!-- None. All changes modify or remove requirements on existing capabilities. -->

### Modified Capabilities

- `data-backup-and-recovery`: Retire `mode: "upgrade"` and `v2Remaining` from corpus rebuild acceptance/status and remove the in-place v2-to-v3 upgrade requirement while preserving bare-metal `mode: "rebuild"` disaster recovery and Zero-AI v3 fast path.
- `background-processing`: Restrict `recipe-rebuild` `rebuildMode` to disaster-recovery `"force-rebuild"` semantics without `"upgrade-v3"`.
- `supper-servings`: Require Schema.org Recipe v3 (`contentSchemaVersion: 3`) structured ingredient content exclusively in authoritative projections instead of v2 wording.

## Impact

- **Contracts & generated client:** `specs/openapi/schemas/recipes.yaml`, `specs/openapi/paths/management.yaml`, `specs/openapi/schemas/management.yaml`, `specs/openapi.yaml`, `pwa/src/lib/api/generated/**`.
- **Backend API & workflows:** `api/src/RecipeApi/Services/Recipes/`, `Services/Cooking/`, `Services/StructuredContent/`, `Services/Portability/`, `Services/Management/`, `Services/Recovery/`, `Services/Schedule/`, `Services/Agents/`, `Services/Processors/`, `Workflows/recipe-{corpus-,}rebuild.yaml`, `api/src/RecipeApi.Tests/**`.
- **Database & EF Core:** `api/database/schema.d/010-core.sql`, `api/database/compatibility.d/140-schema-org-v3.sql`, `api/database/{schema,compatibility}.sql`, `api/src/RecipeApi/Models/Recipe.cs`, `api/src/RecipeApi/Data/Configurations/RecipeConfigurations.cs`.
- **PWA & E2E:** `pwa/src/components/planner/CooksMode.tsx`, `pwa/src/components/recipes/detail/*`, `pwa/e2e/mock-api/**`, `pwa/e2e/*.{ts,spec.ts}`, `pwa/src/**/*.test.{ts,tsx}`.
- **Ops & docs:** `scripts/agent/taskfiles/ops.yml`, `api/src/RestClient/07-workflow.rest`, `docs/operations/recovery-exports.md`, `docs/generated/*`.

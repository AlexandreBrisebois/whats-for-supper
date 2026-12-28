# Design

## Context and Existing Ownership

See `proposal.md` for motivation, resolved decisions (`D1`–`D4`), and consequential exclusions. Current dual-version (`contentSchemaVersion: 2..3`) behavior spans five seams:

- **OpenAPI & generated client (`Phase 0`):** `specs/openapi/schemas/recipes.yaml` (`RecipeDto.contentSchemaVersion` `2..3`), `specs/openapi/paths/management.yaml` and `specs/openapi/schemas/management.yaml` (`CorpusRebuildRequest.mode` `[upgrade, rebuild]` default `upgrade`; `CorpusRebuildStatusResponse.v2Remaining`), bundled `specs/openapi.yaml`, and `pwa/src/lib/api/generated/**`.
- **Backend recipe reading, step projection & corpus rebuild (`Phase 1A`):**
  - `api/src/RecipeApi/Services/Recipes/SchemaOrgRecipeDocumentReader.cs` (`IsV3Document` sniffing), `SchemaOrgRecipeMapper.cs` (`ValidateContent` accepting `2 or 3` and v2 roles `whole`/`absolute`/`perItem`; `FromSchemaOrg` v2 fallback), `SchemaOrgRecipeDocumentWriter.cs` (`TryParseExisting` fallback), `Services/Portability/PortableRecipeEnvelopeReader.cs` (dead `requireStrictBoundary1 == false` fallback), `Services/Management/ManagementSeedService.cs` (legacy root `sourceUrl`/`image_count` fallbacks), `Services/Recovery/RecoverySnapshotReader.cs`, and `Services/Schedule/SupperIngredientProjection.cs`.
  - `api/src/RecipeApi/Services/Cooking/CookingStepAllocationGroupResolver.cs` (`105` LoC, v2 `allocationGroup`), `CookingStepBindingValidator.cs`, `CookingStepTextProjector.cs`, `CookingStepProjection.cs`, `Services/StructuredContent/StructuredRecipeRepairPlanner.cs`, `StructuredRecipeSourceConversion.cs`, and `StructuredRecipeOperationHistory.cs`.
  - `api/src/RecipeApi/Services/Management/RecipeCorpusRebuildService.cs` (`ExecuteUpgradeBatchAsync`, `V2Remaining`), `Services/Processors/CorpusRebuildCoordinatorProcessor.cs`, `Workflows/recipe-corpus-rebuild.yaml`, `Workflows/recipe-rebuild.yaml`, `Services/Agents/ExtractRecipeProcessor.cs`, `SynthesizeRecipeProcessor.cs`, `scripts/agent/taskfiles/ops.yml` (`recipes:upgrade`), `api/src/RestClient/07-workflow.rest` (block `C6`), and `docs/operations/recovery-exports.md`.
- **Restore carry-over (`Phase 1B`):** `api/src/RecipeApi/Services/Management/ManagementRestoreService.cs` (`BackfillFinishedDishIndicesAsync`), `api/src/RecipeApi/Models/SeedResult.cs` (`FinishedDishIndicesBackfilled`), and `api/src/RecipeApi.Tests/Services/Management/ManagementRestoreServiceTests.cs`.
- **PWA runtime, E2E mocks & fixtures (`Phase 1C`):** `pwa/src/components/planner/CooksMode.tsx`, `pwa/src/components/recipes/detail/{RecipeDetailReadingBody,useRecipeDetailController,useRecipeInlineEditor}.ts(x)`, `pwa/e2e/mock-api/routes/recipes/{crud,share}.ts`, `pwa/e2e/mock-api/routes/management/library.ts`, `pwa/e2e/mock-api/cooking-step-projection/{allocation-groups,validation,projection}.ts`, `pwa/e2e/mock-api/supper-servings/{projection,refresh}.ts`, `pwa/e2e/{current-recipe,cooking-step-fixture}.ts`, and `pwa/**/*.test.{ts,tsx}` / `pwa/e2e/*.spec.ts`.
- **Database & EF Core invariants (`Phase 2`):** `api/database/schema.d/010-core.sql`, `api/database/compatibility.d/140-schema-org-v3.sql`, `api/database/{schema,compatibility}.sql`, `api/src/RecipeApi/Models/Recipe.cs`, and `api/src/RecipeApi/Data/Configurations/RecipeConfigurations.cs`.

### Terminology Boundaries (Do Not Confuse with Retired Recipe Content v2)

- **Boundary 3 Portability:** `RecipeLibraryExportService.CurrentManifestSchemaVersion = 2` (`manifest.json` `schemaVersion: 2`) and `RecipeShareBundleVersion = "2.0"` (`.txt` `wfs-share` `version: "2.0"`) are the active v3 portable formats and stay untouched.
- **Vocabulary Operation Receipts:** `StructuredRecipeVocabularyHistory` (`OriginalRequestV2`, `StructuredResultV2`, `IsV2`, `CreateV2`, `ReplayV2`, `ValidateOriginalOperationV2`) and `StructuredRecipeEditPlanner.PrepareEditV2` are actively written by v3 structured edits and stay untouched.
- **Tolerant Line Helpers:** `SchemaOrgRecipeMapper.ParseTolerantIngredientLine` and `NormalizeTolerantUnit` are called by v3 `SchemaOrgRecipeDocumentReader` and `SchemaOrgStepDirectionAssembler` and must be retained (or moved into the v3 reader/assembler).

## Decisions and Tradeoffs

- **D1 — Operator pre-flight before code/DDL tightening:** Local (`282/282`) is already upgraded and snapshotted. Beta must confirm `v2Remaining: 0, failed: 0` (including zero soft-deleted/unready `content_schema_version = 2` stragglers) and capture a fresh v3 snapshot before executing Phase 0–2. Keeping dual `2..3` code across multiple releases would preserve ~1,200+ LoC of dead branches; deleting before confirming Beta would break startup/restore against PostgreSQL check constraints.
- **D2 — Keep `409 upgradeRequired` and align `crud.ts`:** `RecipeMutationService.UpdateRecipe` refuses retired raw `ingredients`/`recipeInstructions` and unready-capture structured edits with `409` (`recipe_content_conflict`, `upgradeRequired: true`). Aligning `pwa/e2e/mock-api/routes/recipes/crud.ts` everywhere eliminates false `200 OK` E2E saves without making a breaking DTO removal on `UpdateRecipeDto`.
- **D3 — Proof-gated removal of `BackfillFinishedDishIndicesAsync`:** `ManagementSeedService` already applies `recipe.info` metadata, so `BackfillFinishedDishIndicesAsync` appears redundant, but removing it without testing the skipped-by-seed unfinished-recipe case risks silent loss of a chosen finished-dish photo. A failing-first/proving TDD test gates deletion.
- **D4 — Rebuild-only corpus endpoint & `"convert"` replay retirement:** Removing `mode: "upgrade"` and `v2Remaining` leaves a single-purpose disaster-recovery endpoint (`mode: "rebuild"`). Historical v1-to-v2 `"kind": "convert"` replay helpers/fixtures (`canonical-old-authority-v1-v3.json`, `canonical-recovery-v1-originals.json`) are retired once Beta's post-upgrade snapshot confirms zero `"convert"` rows in `structured_recipe_operations`; if historical `workflow_tasks` logs still carry `contentSchemaVersion: 2`, `RecipeAgentSupport.ValidateExtractionOrSynthesisHistory` stays tolerant of `2 or 3` while live `recipes` and `structured_content` are strictly `3`.

## First Observable Slice

**Phase 0 (`Slice 1`) — Contract & Kiota Anchor:** Tighten `specs/openapi/schemas/recipes.yaml` (`contentSchemaVersion: 3`), `specs/openapi/paths/management.yaml`, and `specs/openapi/schemas/management.yaml` (`mode: [rebuild]`, remove `v2Remaining`), bundle `specs/openapi.yaml`, and regenerate `pwa/src/lib/api/generated/**` via `task gen:client`. Verified immediately with `task spec:check`, `task gen:client:check`, and `task check:contracts`.

After Phase 0 lands, three parallel-safe Phase 1 workers execute with disjoint ownership (`0` direct or choke-point collisions):

1. **Phase 1A (`api-v3-core`):** Backend v2 reader, step-binding, and `upgrade-v3` removal + unit/integration tests.
2. **Phase 1B (`api-restore`):** `BackfillFinishedDishIndicesAsync` TDD proof and removal in `ManagementRestoreService.cs` / `SeedResult.cs`.
3. **Phase 1C (`pwa-v3`):** PWA `contentSchemaVersion === 3` narrowing, `crud.ts` `409 upgradeRequired` parity, v2 mock cleanup, and v3 fixture updates.

**Phase 2 (`Slice 3`)** runs sequentially after all Phase 1 writers emit `3` everywhere: tighten PostgreSQL DDL (`010-core.sql`, `140-schema-org-v3.sql`, `task db:bundle`) and EF Core (`Recipe.cs`, `RecipeConfigurations.cs`), regenerate `docs/generated/*`, and run a single `task verify`.

## Persistence and Side Effects

- `recipes.content_schema_version` changes from `DEFAULT 2` and `CHECK (content_schema_version IN (2, 3))` to `DEFAULT 3` and `CHECK (content_schema_version = 3)` in `api/database/schema.d/010-core.sql` and idempotently in `api/database/compatibility.d/140-schema-org-v3.sql` (`ALTER COLUMN content_schema_version SET DEFAULT 3` + drop/recreate `recipes_content_schema_version_check`).
- EF Core (`Recipe.cs` initializer and `RecipeConfigurations.cs`) mirrors `DEFAULT 3` and `content_schema_version = 3` so newly created capture stubs start at `3` with `StructuredContent = null` until extraction completes.
- `api/database/schema.sql` and `api/database/compatibility.sql` are regenerated solely via `task db:bundle`.

## Compatibility, Rollout and Reversal

- **Pre-flight gate (`Slice 0`):** Every live deployment (Local already verified `282/282`; Beta pending) MUST run `task recipes:upgrade`, confirm `GET /api/management/recipes/rebuild/status` reports `v2Remaining: 0, inProgress: 0, failed: 0`, verify zero soft-deleted/unready `content_schema_version = 2` rows in `recipes`, verify zero `"convert"` rows in `structured_recipe_operations`, and capture a fresh v3 exact recovery snapshot + `sync/to-disk` export before deploying Phase 2 DDL.
- **Irreversibility & recovery:** Tightening `recipes_content_schema_version_check` rejects any pre-v3 database row or backup. Recovery from bare-metal loss uses `POST /api/management/recipes/rebuild` with `mode: "rebuild"` (`task recipes:rebuild`), which hydrates valid v3 `recipe.json` with zero AI calls and reconstructs missing/corrupt records from `recipe.info` / `original/*`.
- **Rollout order:** Phase 0 (OpenAPI/Kiota) -> Phase 1A/1B/1C (API + PWA emitters all produce `3`) -> Phase 2 (PostgreSQL constraint + EF default + `task verify`).

## Risks and Deferrable Questions

- **Risk — Unmigrated soft-deleted or unready `content_schema_version = 2` rows on Beta:** `ALTER TABLE ... ADD CONSTRAINT recipes_content_schema_version_check CHECK (content_schema_version = 3)` will fail if any row (even soft-deleted or unready) remains at `2`. Mitigation: `Slice 0` explicitly checks for and resolves/purges straggler `2` rows on Beta before Phase 2 deploys.
- **Risk — Historical `workflow_tasks` rows with `contentSchemaVersion: 2` on Beta:** If Beta's post-upgrade snapshot retains historical extraction/synthesis task logs stamped `2`, keep `RecipeAgentSupport.ValidateExtractionOrSynthesisHistory` tolerant of `2 or 3` while enforcing `3` on live `recipes` and `structured_content`.

# Retired format removal plan (Schema.org Recipe v2 → v3-only)

> **Grounded in:** [North Star](../creative-direction-north-star.md), [Visual Language Reference](../visual-language-reference.md), [Everyday Household lens](../../../.agents/prompts/busy-review.md), and [Review Panelists](../../../.agents/prompts/review-panelists.md).

`schema-org-recipe-v3` established strict Boundary 1 `https://schema.org/Recipe` v3 (`contentSchemaVersion: 3`), upgraded all `282/282` local household recipes in-place with deterministic UUIDv5 identities, and deleted the earlier v1→v2 `recipe-format-migration` workflow. Transitional dual-version (`contentSchemaVersion: 2..3`) readers, v2 step-binding projection code (`whole`, `absolute`, `perItem`, `allocationGroup`), the `recipe-corpus-rebuild` `mode: "upgrade"` (`upgrade-v3`) path, and `contentSchemaVersion: 2` test/mock fixtures remain across the database, API, OpenAPI contract, PWA, and OpenSpec specifications.

This updated plan retires `contentSchemaVersion: 2` completely once every deployment has upgraded to v3, while closing the two remaining carry-over items from the earlier format cleanup (`BackfillFinishedDishIndicesAsync` restore proof and Playwright mock `PATCH` `409 upgradeRequired` parity).

> **Terminology Guardrail — Active v3 Infrastructure Named `"2"` / `"2.0"` (Do NOT Retire):**
>
> - **Boundary 3 Portability Formats:** Library Export `manifest.json` `schemaVersion: 2` (`RecipeLibraryExportService.CurrentManifestSchemaVersion = 2`) and `.txt` (`text/plain`) `wfs-share` `version: "2.0"` (`RecipeShareBundleVersion = "2.0"`) are the **current v3** Zero-PII / Zero-AI portable formats introduced by `schema-org-recipe-v3`.
> - **Vocabulary Operation Receipts:** `StructuredRecipeVocabularyHistory` (`OriginalRequestV2`, `StructuredResultV2`, `IsV2`, `CreateV2`, `ReplayV2`, `ValidateOriginalOperationV2`) and `StructuredRecipeEditPlanner.PrepareEditV2` represent food-vocabulary-qualified operation receipts (as opposed to pre-vocabulary v1 receipts) and are actively written by v3 structured edits. Only historical `"kind": "convert"` v1→v2 conversion branches are legacy.
> - **Tolerant Line Helpers:** `SchemaOrgRecipeMapper.ParseTolerantIngredientLine` and `NormalizeTolerantUnit` are called by v3 `SchemaOrgRecipeDocumentReader` and `SchemaOrgStepDirectionAssembler` as text-parsing helpers and must be retained (or moved into the v3 reader/assembler).

---

## Executive Decision Guide (How to Read & Action This Plan)

- **`P0 Must-Have`:** Protects live household data on every install before any v2 reader, upgrade mode, or database check constraint is tightened.
- **`P1 Should-Have`:** Locks v3-only OpenSpec/OpenAPI contracts, removes dual v2/v3 runtime/step-binding/upgrade branches across API and PWA, and enforces `409 upgradeRequired` mock parity.
- **`P2 Nice-to-Have`:** Removes transitional restore repair (`BackfillFinishedDishIndicesAsync`) once proven redundant by test.
- **`Hold / Defer`:** Intentionally retained disaster-recovery or compatibility boundaries recorded below.

### How to Kick Off Any Slice

- **Operator pre-flight (`Slice 0`):** Confirm every non-local install reports `v2Remaining: 0` and has a fresh v3 snapshot before starting code or contract slices.
- **Contract & OpenSpec anchor (`Slice 1` — Phase 0):** Requires explicit user approval because it edits `openspec/specs/` and `specs/openapi/` before regenerating `pwa/src/lib/api/generated/`.
- **Parallel implementation (`Slices 2A, 2B, 2C` — Phase 1):** Disjoint file ownership verified via `task verify:plan -- --workers` (`0` direct or choke-point collisions). Can run via parallel subagents (`swarm-modularity`) after Phase 0 lands.
- **Database constraint tightening & verification (`Slice 3` — Phase 2):** Tightens PostgreSQL `content_schema_version = 3` and EF defaults after all Phase 1 writers stop emitting v2 rows, regenerates maps, and runs a single repository `task verify`.
- **UX reshape:** None. No slice alters visual layout, copy, or SVG design boards.

---

## Open Decisions (Options + Panel & North Star Recommendations)

### Decision 1 · `D1` When to delete `mode: "upgrade"` (`upgrade-v3`) and tighten `content_schema_version = 3`

- **The Decision:** Removing v2 readers, `mode: "upgrade"`, and `content_schema_version = 2` before every deployed household server upgrades would reject unmigrated rows on startup, seed, or restore.
- **Propositions:**
  - **Option A — Retire immediately after every known install confirms `v2Remaining: 0` and captures a fresh v3 snapshot:** run `task recipes:upgrade` on Beta (and any other install), verify `GET /api/management/recipes/rebuild/status` reports `v2Remaining: 0, failed: 0`, capture fresh v3 exact recovery snapshots, then remove `mode: "upgrade"` while **keeping** bare-metal `mode: "rebuild"` (`task recipes:rebuild`) for disaster recovery from `recipe.info` / `original/*`.
  - **Option B — Keep dual `2..3` readers and `mode: "upgrade"` across multiple releases:** safer for unmonitored installs, but keeps ~1,200+ lines of dead v2 parsing, step-binding allocation groups, and dual-version branches alive across API and PWA.
  - **Option C — Delete v2 support without checking non-local installs:** strands any unmigrated v2 recipe behind a PostgreSQL check constraint failure.
- **Decided — Option A (Beta pending `Slice 0`):**
  - **Panel & North Star validation:** _Quiet Dependability_ and the Grandparents lens reject Option C (no household recipe may silently break on deploy). Local (`282/282`) is already upgraded and snapshotted; Beta still needs to run `task recipes:upgrade` and capture a fresh v3 snapshot in `Slice 0` before Slices 1–3 execute, leaving `mode: "rebuild"` as the single disaster-recovery path without carrying dead v2 upgrade branches (Option B).

### Decision 2 · `D2` `PATCH /api/recipes/{id}` rejection of retired raw edit fields

- **The Decision:** `RecipeMutationService.UpdateRecipe` returns `409` (`recipe_content_conflict`, `upgradeRequired: true`) for retired raw fields (`ingredients`, `recipeInstructions`), for structured edits on an unready capture (`StructuredContent == null`), and for a `servings` change that bypasses structured content.
- **Propositions:**
  - **Option A — Keep the `409 upgradeRequired` guard and align the Playwright mock (`crud.ts`):** recipes still being captured have `StructuredContent == null`, so the guard remains meaningful and tests stop reporting false `200` saves.
  - **Option B — Remove `ingredients` and `recipeInstructions` from `UpdateRecipeDto`:** breaking contract change for little gain while read-only rendered `ingredients` / `recipeInstructions` arrays remain on `RecipeDto`.
- **Strong Recommendation — Option A:**
  - **Panel & North Star validation:** An explicit `409` refusal is honest; silently ignoring retired fields or letting E2E mocks succeed where production refuses violates contract-mock parity.

### Decision 3 · `D3` Finished-dish photo repair during merge restore

- **The Decision:** `ManagementRestoreService.BackfillFinishedDishIndicesAsync` re-reads `recipe.info` for every recipe with `StructuredContent == null` to copy `FinishedDishImageIndex`, even though `ManagementSeedService` already applies `recipe.info` metadata.
- **Propositions:**
  - **Option A — Remove it after a TDD test proves an unfinished recipe's chosen photo survives restore (including when skipped by seed):** shrinks `ManagementRestoreService.cs` (`512` LoC hotspot).
  - **Option B — Keep it:** zero risk, leaves redundant file I/O in restore.
- **Strong Recommendation — Option A, gated on that test:**
  - **Panel & North Star validation:** Mom's lens requires zero silent loss of a chosen finished-dish photo; proving the skipped-by-seed unfinished-recipe case first makes deletion safe.

### Decision 4 · `D4` Corpus rebuild status contract & historical v1→v2 `"convert"` receipts

- **The Decision:** `CorpusRebuildRequest.mode` currently defaults to `"upgrade"` (`enum: [upgrade, rebuild]`), `CorpusRebuildStatusResponse` exposes `v2Remaining`, and `StructuredRecipeSourceConversion` / `*History.cs` retain v1→v2 `"kind": "convert"` replay helpers tested against `canonical-old-authority-v1-v3.json`.
- **Propositions:**
  - **Option A — Simplify corpus rebuild to disaster-recovery `rebuild` only and retire v1→v2 `"convert"` replay once snapshots have zero v2 operation rows:** remove `upgrade` from `CorpusRebuildRequest.mode`, remove `v2Remaining` from `CorpusRebuildStatusResponse` (keeping `total`, `readyCount`/`v3Count`, `inProgress`, `failed`, `failedRecipeIds`), and retire `ConvertLines`/`BindSupplies`/`ConvertInstructions` + `"convert"` replay fixtures once confirmed absent from live/snapshot `structured_recipe_operations` (`0` rows on local after Slice 4A).
  - **Option B — Keep `v2Remaining: 0` on the status DTO and retain `retainedHistory: true` `ContentSchemaVersion is 2 or 3` replay indefinitely:** avoids touching `management.yaml` and historical fixture files.
- **Decided — Option A (execute in `Slice 1` & `Slice 2A` once `Slice 0` completes; pre-check Beta snapshot `structured_recipe_operations` & `workflow_tasks`):**
  - **Panel & North Star validation:** Systems & Architecture panelists favor single-purpose operational endpoints (`rebuild` from disk) and removing dead regex conversion trees once every active snapshot is v3-pure. If Beta's post-upgrade snapshot still retains historical `workflow_tasks` receipts with `contentSchemaVersion: 2`, keep `ValidateExtractionOrSynthesisHistory` tolerant of historical task logs (`2 or 3`) while tightening live `recipes` and `structured_content` strictly to `3`.

---

## Prioritized Roadmap Summary

- [ ] **Slice 0 · P0 Confirm v3 upgrade & fresh snapshots on every install (`R0`)** — Local complete (`282/282` v3); confirm Beta (`v2Remaining: 0`) + fresh v3 snapshot before code removal
- [ ] **Slice 1 · P1 Phase 0: Lock v3-only OpenSpec & OpenAPI contracts (`R1`)** — requires user approval; updates `openspec/specs/`, `specs/openapi/`, and generated Kiota client
- [ ] **Slice 2A · P1 Phase 1 (`api-v3-core`): Purge backend v2 readers, v2 step bindings & `upgrade-v3` mode (`R2A`)** — parallel-safe backend core cleanup
- [ ] **Slice 2B · P2 Phase 1 (`api-restore`): Prove & remove `BackfillFinishedDishIndicesAsync` (`R2B`)** — parallel-safe carry-over `D3`
- [ ] **Slice 2C · P1 Phase 1 (`pwa-v3`): Enforce v3-only PWA runtime, mock `409 upgradeRequired` parity & v3 fixtures (`R3`)** — parallel-safe frontend + E2E mock cleanup
- [ ] **Slice 3 · P1 Phase 2: Tighten PostgreSQL `content_schema_version = 3`, regenerate maps & run `task verify` (`R4`)** — sequential integration & DB check constraint lock

---

## Mode A Modularity Placement & Parallel Execution Topology

Quantitative pre-check (`task agent:modularity` & `task verify:plan -- --workers`) confirms **zero new files or constructor dependencies** are introduced—every touched hotspot shrinks by subtracting transitional v2 branches, and Phase 1 workers have **zero direct or choke-point collisions**:

| Phase / Worker               | Planned Target File(s)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Hotspot Subtracted / Choke Point Avoided                                                                                                                                                                          | Slice Verification Scope                                                                                                                                                | Parallel-Safe?         |
| :--------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------- |
| **Phase 0 (`Slice 1`)**      | `openspec/specs/{data-backup-and-recovery,background-processing,supper-servings}/spec.md`, `specs/openapi/{paths/management,schemas/management,schemas/recipes}.yaml`, `pwa/src/lib/api/generated/**`                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Anchors shared OpenAPI & Kiota types once upfront so Phase 1 API and PWA workers never contend on `specs/openapi.yaml` or `generated/`.                                                                           | `task spec:check`, `task gen:client`, `task check:contracts`                                                                                                            | Sequential anchor      |
| **Phase 1A (`api-v3-core`)** | `SchemaOrgRecipeMapper.cs` (`389` LoC), `SchemaOrgRecipeDocumentReader.cs`, `SchemaOrgRecipeDocumentWriter.cs`, `CookingStepBindingValidator.cs` (`331` LoC), `CookingStepTextProjector.cs` (`419` LoC), `CookingStepProjection.cs`, `CookingStepAllocationGroupResolver.cs` (delete), `RecipeCorpusRebuildService.cs` (`476` LoC), `ExtractRecipeProcessor.cs`, `SynthesizeRecipeProcessor.cs`, `StructuredRecipeRepairPlanner.cs`, `PortableRecipeEnvelopeReader.cs`, `RecoverySnapshotReader.cs`, `SupperIngredientProjection.cs`, `ops.yml`, `07-workflow.rest`, `recovery-exports.md`, `api/src/RecipeApi.Tests/**` (excl. `ManagementRestoreServiceTests.cs`) | Deletes `CookingStepAllocationGroupResolver.cs` (`105` LoC) and strips ~600+ LoC of v2 branches from top CRAP-risk hotspots (`CookingStepTextProjector`, `CookingStepBindingValidator`, `SchemaOrgRecipeMapper`). | `task test:api:unit`, `task test:api`, `task lint:api`                                                                                                                  | **Yes** (with 1B & 1C) |
| **Phase 1B (`api-restore`)** | `ManagementRestoreService.cs` (`512` LoC), `Models/SeedResult.cs`, `ManagementRestoreServiceTests.cs`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Shrinks `ManagementRestoreService.cs` (`512` LoC hotspot) without touching `ManagementSeedService.cs` or `SchemaOrgRecipeMapper.cs`.                                                                              | `task test:api -- --filter ManagementRestoreServiceTests`                                                                                                               | **Yes** (with 1A & 1C) |
| **Phase 1C (`pwa-v3`)**      | `CooksMode.tsx` (`505` LoC), `RecipeDetailReadingBody.tsx`, `useRecipeDetailController.ts`, `useRecipeInlineEditor.ts`, `pwa/e2e/mock-api/routes/recipes/{crud,share}.ts`, `pwa/e2e/mock-api/routes/management/library.ts`, `pwa/e2e/mock-api/cooking-step-projection/{allocation-groups,validation,projection}.ts`, `pwa/e2e/mock-api/supper-servings/{projection,refresh}.ts`, `pwa/e2e/{current-recipe,cooking-step-fixture}.ts`, `pwa/**/*.test.{ts,tsx}`, `pwa/e2e/*.spec.ts`                                                                                                                                                                                  | Narrows `CooksMode.tsx` (`#1` repo friction hotspot) to single-version `=== 3`, deletes v2 mock `groupAmounts`/`perItem` branches, and aligns `crud.ts` `PATCH` `409` parity.                                     | `task test:unit`, `task typecheck`, `task lint:pwa`, `WFS_PWA_PORT=3123 WFS_ISOLATED_RUNNER=1 task test:e2e -- pwa/e2e/recipes.spec.ts pwa/e2e/cook-mode-steps.spec.ts` | **Yes** (with 1A & 1B) |
| **Phase 2 (`Slice 3`)**      | `api/database/schema.d/010-core.sql`, `api/database/compatibility.d/140-schema-org-v3.sql`, `api/database/{schema,compatibility}.sql`, `Models/Recipe.cs`, `Data/Configurations/RecipeConfigurations.cs`, `docs/generated/*`                                                                                                                                                                                                                                                                                                                                                                                                                                        | Defers `CHECK (content_schema_version = 3)` and `Recipe.ContentSchemaVersion = 3` until all Phase 1 writers and test fixtures emit `3`, avoiding mid-flight constraint failures.                                  | `task db:bundle`, `task migrate`, `task test:database`, `task verify`                                                                                                   | Sequential finale      |

---

## Wave-by-Wave Evaluation Matrix

### Wave 0 — Protect live household data

| ID       | Proposal                                                      | Household Litmus (`busy-review`)                            | Panelists Signal (`review-panelists`)                        | North Star Fit & Priority                  |
| :------- | :------------------------------------------------------------ | :---------------------------------------------------------- | :----------------------------------------------------------- | :----------------------------------------- |
| **`R0`** | Confirm `v2Remaining: 0` & fresh v3 snapshot on every install | Pass: preserves 100% of recipe IDs, edits, and `original/*` | Grandparents: every saved dish opens and scales without loss | **`P0 Must-Have`** _(Quiet Dependability)_ |

### Wave 1 — Contract anchor & dual-path code retirement

| ID        | Proposal                                                                 | Household Litmus (`busy-review`)                         | Panelists Signal (`review-panelists`)                                      | North Star Fit & Priority                     |
| :-------- | :----------------------------------------------------------------------- | :------------------------------------------------------- | :------------------------------------------------------------------------- | :-------------------------------------------- |
| **`R1`**  | Lock v3-only OpenSpec & OpenAPI contracts (`contentSchemaVersion: 3`)    | Pass: no UI churn; specs match single v3 reality         | Systems: prevents agents from re-implementing retired v2 support           | **`P1 Should-Have`** _(Zero-Drift Contracts)_ |
| **`R2A`** | Delete backend v2 readers, v2 step-binding roles & `upgrade-v3` workflow | Caution: gated on `R0` + `D1` across all installs        | Architecture: deletes `CookingStepAllocationGroupResolver` & ~600+ v2 LoC  | **`P1 Should-Have`** _(Modularity & Hygiene)_ |
| **`R2B`** | Remove `BackfillFinishedDishIndicesAsync` after unfinished-restore test  | Caution: chosen finished-dish photo must survive restore | Mom: zero silent loss of chosen dish photo                                 | **`P2 Nice-to-Have`** _(Honest Recovery)_     |
| **`R3`**  | Enforce v3-only PWA checks, mock `409 upgradeRequired` & v3 fixtures     | Pass: browser tests cannot report a false "saved" edit   | QA / Systems: E2E mock matches `RecipeMutationService` & v3 step projector | **`P1 Should-Have`** _(Honest Test Evidence)_ |

### Wave 2 — Database invariant lock & repository verification

| ID       | Proposal                                                              | Household Litmus (`busy-review`)                            | Panelists Signal (`review-panelists`)                                         | North Star Fit & Priority                    |
| :------- | :-------------------------------------------------------------------- | :---------------------------------------------------------- | :---------------------------------------------------------------------------- | :------------------------------------------- |
| **`R4`** | Tighten PostgreSQL `CHECK (content_schema_version = 3)` & `DEFAULT 3` | Pass: new capture stubs start at `3`; DB enforces invariant | Database: single-version schema check prevents regression at storage boundary | **`P1 Should-Have`** _(Single-Path Storage)_ |

---

## Ready-to-Execute Brief: Slice 0 — Confirm v3 upgrade & fresh snapshots on every install

> **Why this matters (Human context):** Local was upgraded (`282/282` v3) and snapshotted in `schema-org-recipe-v3` Slice 4A. Any other live install (Beta or household server) must reach `v2Remaining: 0` with a fresh v3 snapshot before `mode: "upgrade"` is deleted and PostgreSQL enforces `content_schema_version = 3` (`D1`).

### Scope

1. **`R0` · Confirm `v2Remaining: 0` and capture fresh v3 baselines on every install**
   - **Current:** Local is verified (`282/282` v3, snapshot `6462f5bf-1ae5-49c2-b423-ed749b4a672d`, demo baseline `a4ead541-e4bd-4fab-9779-79018d785183`). Non-local installs have not yet been recorded in this table.
   - **Target:** Every active deployment reports `v2Remaining: 0, inProgress: 0, failed: 0` (including zero unready/deleted rows left at `content_schema_version = 2`) and holds a fresh v3 exact recovery snapshot and `sync/to-disk` export.
   - **Operator steps per remaining install:**
     1. Run `task db:backup` and archive `data/app/recipes/*/recipe.{json,info}`.
     2. Trigger `POST /api/management/recipes/rebuild` with `{"mode":"upgrade","syncToDisk":true}` and `X-Hearth-Secret` (or `task recipes:upgrade`).
     3. Poll `GET /api/management/recipes/rebuild/status` until `inProgress: 0`. Confirm `v2Remaining: 0` and `failed: 0` (resolve or purge any soft-deleted/unready `content_schema_version = 2` stragglers so the table has zero `2` rows).
     4. Capture a fresh exact recovery snapshot (`POST /api/management/recovery/snapshots`) and confirm `structured_recipe_operations` has zero v2 `"convert"` rows.

| Install | `v2Remaining: 0` & `failed: 0` confirmed           | Fresh v3 snapshot & `sync/to-disk` export                                             |
| :------ | :------------------------------------------------- | :------------------------------------------------------------------------------------ |
| Local   | Yes (`282/282` in `schema-org-recipe-v3` Slice 4A) | Yes (`6462f5bf-1ae5-49c2-b423-ed749b4a672d` / `a4ead541-e4bd-4fab-9779-79018d785183`) |
| Beta    | Pending (blocking gate for Slices 1–3)             | Pending (blocking gate for Slices 1–3)                                                |

### Verification Commands for Slice 0

None in the repository. Record the live `GET /api/management/recipes/rebuild/status` output and snapshot IDs in the table above.

### Kickoff Prompt

This slice is an operator step on live household data. Complete the Beta row yourself before authorizing Slices 1–3.

---

## Ready-to-Execute Brief: Slice 1 (Phase 0) — Lock v3-only OpenSpec & OpenAPI contracts

> **Why this matters (Human context):** Prevents later agents from re-introducing v2 readers or `mode: "upgrade"` and generates the single-version TypeScript client once upfront so Phase 1 backend and frontend workers can execute in parallel without contract drift (`D1`, `D4`). **Gate:** Requires explicit user approval to edit `openspec/` and `specs/`.

### Scope

1. **`R1` · OpenSpec delta specs (`/openspec-propose retire-recipe-format-v2`)**
   - **Owner:** `openspec/specs/data-backup-and-recovery/spec.md`, `openspec/specs/background-processing/spec.md`, `openspec/specs/supper-servings/spec.md` (plus sweep of `recipe-capture`, `recipe-editing`, `cooking`, `grocery-shopping`, `demo-household`)
   - **Current:**
     - `data-backup-and-recovery` (`lines 731–763`) specifies `mode: "upgrade"`, `v2Remaining` in `/api/management/recipes/rebuild/status`, and `"Requirement: Upgrade active v2 recipes in place while preserving edits and history"`.
     - `background-processing` (`lines 696–702`) specifies `rebuildMode` (`"upgrade-v3"` or `"force-rebuild"`).
     - `supper-servings` (`lines 110, 129`) still refers to `"structured v2 ingredient content"` / `"structured v2 content"`.
   - **Target:**
     - Retire the v2→v3 `"upgrade"` mode and `v2Remaining` requirement while keeping bare-metal disaster-recovery corpus rebuild (`POST /api/management/recipes/rebuild` from `recipe.info` / `original/*` with zero-AI fast path for valid v3 `recipe.json`).
     - Update `background-processing` `recipe-rebuild` to disaster-recovery rebuild semantics only (`"force-rebuild"`).
     - Update `supper-servings` (and any remaining spec phrasing) to state `Schema.org Recipe v3` (`contentSchemaVersion: 3`) exclusively, while keeping Boundary 3 `schemaVersion: 2` library exports and `.txt` `wfs-share` `version: "2.0"` untouched.
2. **`R1` · OpenAPI contract & Kiota client regeneration**
   - **Owner:** `specs/openapi/schemas/recipes.yaml`, `specs/openapi/paths/management.yaml`, `specs/openapi/schemas/management.yaml`, bundled `specs/openapi.yaml`, `pwa/src/lib/api/generated/**`
   - **Current:** `RecipeDto.contentSchemaVersion` permits `minimum: 2, maximum: 3`; `CorpusRebuildRequest.mode` has `enum: [upgrade, rebuild], default: upgrade`; `CorpusRebuildStatusResponse` requires `v2Remaining`.
   - **Target:** Tighten `RecipeDto.contentSchemaVersion` to `minimum: 3, maximum: 3` (nullable while capture is unready); restrict `CorpusRebuildRequest.mode` to `[rebuild]` (default `rebuild`) and remove `v2Remaining` from `CorpusRebuildStatusResponse`; regenerate `specs/openapi.yaml` and `pwa/src/lib/api/generated/**` via `task gen:client`.

### Verification Commands for Slice 1

```bash
task spec:check
task gen:client
task gen:client:check
task check:contracts
```

### Kickoff Prompt

```text
Execute Slice 1 (R1 — Phase 0) from docs/design/plans/retired-format-removal-plan.md. First confirm with me that the Slice 0 table is complete and that modifying openspec/ and specs/ is approved. Propose an OpenSpec change retire-recipe-format-v2 updating data-backup-and-recovery, background-processing, and supper-servings (and sweeping sibling specs) to remove v2 recipe content and corpus mode="upgrade"/v2Remaining while preserving bare-metal mode="rebuild", library export schemaVersion 2, and .txt wfs-share version "2.0". Update specs/openapi/schemas/recipes.yaml (contentSchemaVersion minimum 3, maximum 3) and specs/openapi/{paths,schemas}/management.yaml (rebuild-only CorpusRebuildRequest and CorpusRebuildStatusResponse without v2Remaining), then run task gen:client, task gen:client:check, task check:contracts, and task spec:check. Stop for my review before Phase 1.
```

---

## Ready-to-Execute Brief: Slice 2A (Phase 1 Worker `api-v3-core`) — Purge backend v2 readers, v2 step bindings & `upgrade-v3` mode

> **Why this matters (Human context):** Removes ~600+ lines of dead v2 parsing, random-GUID fallback hydration, v2 step-binding allocation groups, and the temporary `upgrade-v3` workflow path so every backend read, seed, import, repair, and step projection has one deterministic v3 code path (`D1`, `D4`).

### Scope

1. **`R2A.1` · Strict v3-only `SchemaOrgRecipeMapper` & portable/seed readers**
   - **Owner:** `api/src/RecipeApi/Services/Recipes/SchemaOrgRecipeDocumentReader.cs`, `SchemaOrgRecipeMapper.cs`, `SchemaOrgRecipeDocumentWriter.cs`, `Services/Portability/PortableRecipeEnvelopeReader.cs`, `Services/Management/RecipeLibraryImportService.cs`, `Services/Recipes/RecipeShareBundleService.cs`, `Services/Management/ManagementSeedService.cs`, `Services/Recovery/RecoverySnapshotReader.cs`, `Services/Schedule/SupperIngredientProjection.cs`
   - **Current:** `SchemaOrgRecipeDocumentReader.IsV3Document` sniffs v3 vs. v2; `SchemaOrgRecipeMapper.ValidateContent` accepts `2 or 3` and v2 binding roles (`whole`, `absolute`, `perItem`); `FromSchemaOrg` falls back to ~150 LoC of v2 regex/random-GUID conversion; `PortableRecipeEnvelopeReader.HydrateRecipeFromBoundary1Json` carries a dead `requireStrictBoundary1 == false` v2 fallback; `RecoverySnapshotReader` and `SupperIngredientProjection` accept `2 or 3`.
   - **Target:**
     - Delete `IsV3Document`; make `FromSchemaOrg` unconditionally delegate to `SchemaOrgRecipeDocumentReader.ReadV3`, deleting `ReadIngredientsAndSupplyNames`, `ReadIngredientTextsFromMetadata`, and `ResolveSupplyNames` (**keep** `ParseTolerantIngredientLine` and `NormalizeTolerantUnit` for the v3 reader/assembler).
     - Tighten `ValidateContent` to `ContentSchemaVersion == 3` and v3 binding roles only (`inline_quantity`, `dual_tier`, `equivalence`, `omitted_amount`, `pantry_dose`, `fraction`, `remainder`, `fixed`, `mention`); simplify `SchemaOrgRecipeDocumentWriter.TryParseExisting` to `ParseStrict` without `languageCode` fallback.
     - Remove `requireStrictBoundary1` and the dead v2 fallback from `PortableRecipeEnvelopeReader`; remove legacy root `sourceUrl` / `image_count` JSON fallbacks in `ManagementSeedService`; require `content_schema_version == 3` in `RecoverySnapshotReader.ValidateV3RecipeRowColumns`; require `ContentSchemaVersion == 3` in `SupperIngredientProjection`.
2. **`R2A.2` · Delete v2 step-binding validator, projector & repair branches**
   - **Owner:** `api/src/RecipeApi/Services/Cooking/CookingStepAllocationGroupResolver.cs` (**delete**), `CookingStepProjectionModels.cs`, `CookingStepBindingValidator.cs`, `CookingStepTextProjector.cs`, `CookingStepProjection.cs`, `Services/StructuredContent/StructuredRecipeRepairPlanner.cs`, `StructuredRecipeV3RepairBindings.cs`, `StructuredRecipeSourceConversion.cs`, `StructuredRecipeOperationHistory.cs`, `StructuredRecipeVocabularyHistory.cs`
   - **Current:** `CookingStepAllocationGroupResolver.cs` (`105` LoC) and ~250 LoC across `CookingStepBindingValidator.cs` / `CookingStepTextProjector.cs` / `CookingStepProjection.cs` / `StructuredRecipeRepairPlanner.cs` implement v2 `allocationGroup`, `perItem`, `whole`, `absolute`, and `ConvertInstructions` step repair.
   - **Target:** Delete `CookingStepAllocationGroupResolver.cs`; strip v2 roles and `ContentSchemaVersion < 3` branches from `CookingStepBindingValidator`, `CookingStepTextProjector`, `CookingStepProjection`, and `StructuredRecipeRepairPlanner` (always `ContentSchemaVersion = 3` via `StructuredRecipeV3RepairBindings.ApplyV3StepRepair`). Per `D4`, retire v1→v2 `ConvertLines`/`BindSupplies`/`ConvertInstructions` and `"kind": "convert"` replay fixtures (`canonical-old-authority-v1-v3.json`, `canonical-recovery-v1-originals.json`) once Beta snapshot check confirms zero `"convert"` rows, **keeping** `StructuredRecipeVocabularyHistory` (`OriginalRequestV2` / `CreateV2` / `ReplayV2`) and `PrepareEditV2` intact for v3 edits (and keeping `RecipeAgentSupport.ValidateExtractionOrSynthesisHistory` tolerant of `2 or 3` only if historical `workflow_tasks` logs still carry `2`).
3. **`R2A.3` · Retire corpus `mode: "upgrade"` (`upgrade-v3`) while preserving bare-metal `mode: "rebuild"`**
   - **Owner:** `api/src/RecipeApi/Services/Management/RecipeCorpusRebuildService.cs`, `Services/Processors/CorpusRebuildCoordinatorProcessor.cs`, `Workflows/recipe-corpus-rebuild.yaml`, `Workflows/recipe-rebuild.yaml`, `Services/Agents/ExtractRecipeProcessor.cs`, `Services/Agents/SynthesizeRecipeProcessor.cs`, `scripts/agent/taskfiles/ops.yml`, `api/src/RestClient/07-workflow.rest`, `docs/operations/recovery-exports.md`
   - **Current:** Supports `mode: "upgrade"` (`ExecuteUpgradeBatchAsync`, `V2Remaining`, `rebuildMode: "upgrade-v3"`, `task recipes:upgrade`, REST block `C6`) alongside `mode: "rebuild"` (`ExecuteRebuildBatchAsync`, `rebuildMode: "force-rebuild"`, `task recipes:rebuild`, REST block `C6b`).
   - **Target:** Remove `ExecuteUpgradeBatchAsync`, `V2Remaining`, `"upgrade-v3"` branches in `ExtractRecipeProcessor` and `SynthesizeRecipeProcessor` (keeping normal `RecipeImportReport` guided repair and `"force-rebuild"` disaster recovery), `task recipes:upgrade` in `ops.yml`, and block `C6` in `07-workflow.rest`; update `docs/operations/recovery-exports.md` line 5 from `contentSchemaVersion: 2..3` to `contentSchemaVersion: 3`.
4. **`R2A.4` · Backend test suite alignment**
   - **Owner:** `api/src/RecipeApi.Tests/**` (excluding `ManagementRestoreServiceTests.cs`)
   - **Target:** Delete v2-only `CookingStepAllocationTests*.cs` and `upgrade-v3` tests; migrate general projection, grocery, and structured-read test arrange helpers from `new StructuredRecipeContent(2, ...)` to `3`.

### Verification Commands for Slice 2A

```bash
task test:api:unit
task test:api
task lint:api
```

### Kickoff Prompt

```text
Execute Slice 2A (R2A — Phase 1 Worker api-v3-core) from docs/design/plans/retired-format-removal-plan.md using TDD. Prerequisite: Slice 0 and Slice 1 (Phase 0) are complete. Own only the backend/ops/doc files listed in Slice 2A (do not touch ManagementRestoreService.cs, ManagementRestoreServiceTests.cs, api/database/, Models/Recipe.cs, RecipeConfigurations.cs, pwa/, specs/, or openspec/). Delete IsV3Document, SchemaOrgRecipeMapper's v2 FromSchemaOrg branch (keeping ParseTolerantIngredientLine and NormalizeTolerantUnit), CookingStepAllocationGroupResolver.cs, all v2 step-binding branches, PortableRecipeEnvelopeReader's dead v2 fallback, and corpus mode="upgrade"/"upgrade-v3"/V2Remaining/task recipes:upgrade while preserving bare-metal mode="rebuild", Boundary 3 export schemaVersion 2 / wfs-share 2.0, and StructuredRecipeVocabularyHistory v2 edit receipts. Update affected backend tests to contentSchemaVersion 3. Verify with task test:api:unit, task test:api, and task lint:api.
```

---

## Ready-to-Execute Brief: Slice 2B (Phase 1 Worker `api-restore`) — Finished-dish photo repair

> **Why this matters (Human context):** A household's chosen finished-dish photo must survive a merge restore without carrying redundant post-restore file scans in `ManagementRestoreService.cs` (`D3`).

### Scope

1. **`R2B` · Prove unfinished-recipe `finishedDishIndex` restore & remove `BackfillFinishedDishIndicesAsync`**
   - **Owner:** `api/src/RecipeApi/Services/Management/ManagementRestoreService.cs`, `api/src/RecipeApi/Models/SeedResult.cs`, `api/src/RecipeApi.Tests/Services/Management/ManagementRestoreServiceTests.cs`
   - **Current:** `RestoreAsync` calls `BackfillFinishedDishIndicesAsync` (`lines 80, 477–505`) to re-read `recipe.info` for every recipe with `StructuredContent == null`.
   - **Target:** Write a TDD test proving the chosen `finishedDishIndex` survives restore for an unfinished recipe (`StructuredContent == null`) whose `recipe.info` selects a finished-dish photo, including when the seed step skips that recipe; remove `BackfillFinishedDishIndicesAsync` and `SeedResult.FinishedDishIndicesBackfilled` if the test passes without it (otherwise keep the step and close the slice with evidence).

### Verification Commands for Slice 2B

```bash
task test:api -- --filter ManagementRestoreServiceTests
task lint:api
```

### Kickoff Prompt

```text
Execute Slice 2B (R2B — Phase 1 Worker api-restore) from docs/design/plans/retired-format-removal-plan.md using TDD. Own only ManagementRestoreService.cs, Models/SeedResult.cs, and ManagementRestoreServiceTests.cs (do not modify specs/, openspec/, or other files). First write a restore test for an existing recipe with StructuredContent == null whose recipe.info selects a finished-dish photo, including the case where the seed step skips that recipe. Remove BackfillFinishedDishIndicesAsync and SeedResult.FinishedDishIndicesBackfilled only if the test passes without it; otherwise keep it and document why. Verify with task test:api -- --filter ManagementRestoreServiceTests and task lint:api.
```

---

## Ready-to-Execute Brief: Slice 2C (Phase 1 Worker `pwa-v3`) — Enforce v3-only PWA runtime, mock `409 upgradeRequired` parity & v3 fixtures

> **Why this matters (Human context):** Eliminates dead `contentSchemaVersion === 2` UI/mock branches and ensures Playwright E2E tests reject retired raw edit fields with `409 upgradeRequired` just like `RecipeMutationService` (`D2`).

### Scope

1. **`R3.1` · Narrow PWA runtime checks strictly to `contentSchemaVersion === 3`**
   - **Owner:** `pwa/src/components/planner/CooksMode.tsx`, `pwa/src/components/recipes/detail/RecipeDetailReadingBody.tsx`, `pwa/src/components/recipes/detail/useRecipeDetailController.ts`, `pwa/src/components/recipes/detail/useRecipeInlineEditor.ts`
   - **Current:** Checks `contentSchemaVersion === 2 || contentSchemaVersion === 3`.
   - **Target:** Check `contentSchemaVersion === 3` exclusively (`null` remains the unready-capture state).
2. **`R3.2` · Align Playwright mock `PATCH` `409 upgradeRequired` (`D2`) & purge v2 mock projection logic**
   - **Owner:** `pwa/e2e/mock-api/routes/recipes/crud.ts`, `pwa/e2e/mock-api/routes/recipes/share.ts`, `pwa/e2e/mock-api/routes/management/library.ts`, `pwa/e2e/mock-api/cooking-step-projection/{allocation-groups,validation,projection}.ts`, `pwa/e2e/mock-api/supper-servings/{projection,refresh}.ts`
   - **Current:**
     - `crud.ts` (`lines 228–299`) only rejects `ingredients` / `recipeInstructions` inside `structuredEditor` / `importedShares` scenarios; outside them, `PATCH` silently accepts retired raw fields with `200 OK`.
     - Mock cooking-step and supper-servings projectors still accept `contentSchemaVersion === 2`, v2 roles (`whole`, `absolute`, `perItem`), and `allocationGroup` (`groupAmounts`, `countProof`, `perItemValid`), and `library.ts` returns `v2Remaining` on `/api/management/recipes/rebuild/status`.
   - **Target:**
     - Match `crud.ts` `PATCH` handler to `RecipeMutationService.UpdateRecipe`: reject `ingredients` and `recipeInstructions` with `409` (`code: 'recipe_content_conflict'`, `upgradeRequired: true`) across all recipes.
     - Narrow mock `isStructuredSchemaVersion`, `share.ts`, and `supper-servings/{projection,refresh}.ts` to `contentSchemaVersion === 3`; delete v2 `groupAmounts`, `validGroup`, `countProof`, `perItemValid`, `countCanCarry`, `annotationValid`, and v2 roles from `mock-api/cooking-step-projection/*`; update `library.ts` rebuild status mock to match the Phase 0 OpenAPI schema without `v2Remaining`.
3. **`R3.3` · Upgrade E2E and Vitest fixtures from `contentSchemaVersion: 2` to `3`**
   - **Owner:** `pwa/e2e/current-recipe.ts`, `pwa/e2e/cooking-step-fixture.ts`, `pwa/e2e/supper-servings-context.spec.ts`, `pwa/e2e/recipes.spec.ts` (and any E2E spec sending retired `PATCH` fields), `pwa/src/lib/api/structured-content-contract.test.ts`, and the `17` Vitest test files under `pwa/src/**/*.test.{ts,tsx}` seeding `contentSchemaVersion: 2`
   - **Target:** Move `asCurrentRecipe` (`current-recipe.ts`) to `contentSchemaVersion: 3`, update `cookingStepRecipe` (`cooking-step-fixture.ts`) from `contentSchemaVersion: 2` / `role: 'whole'` to `contentSchemaVersion: 3` / `role: 'inline_quantity'` (with v3 payload), update `structured-content-contract.test.ts` to assert `contentSchemaVersion: 3`, and bump remaining Vitest fixtures from `2` to `3`.

### Verification Commands for Slice 2C

```bash
task test:unit
task typecheck
task lint:pwa
WFS_PWA_PORT=3123 WFS_ISOLATED_RUNNER=1 task test:e2e -- pwa/e2e/recipes.spec.ts pwa/e2e/cook-mode-steps.spec.ts pwa/e2e/prepared-supper.spec.ts pwa/e2e/structured-package.spec.ts pwa/e2e/supper-servings-context.spec.ts
```

### Kickoff Prompt

```text
Execute Slice 2C (R3 — Phase 1 Worker pwa-v3) from docs/design/plans/retired-format-removal-plan.md using TDD. Prerequisite: Slice 1 (Phase 0 Kiota client regeneration) is complete. Own only files under pwa/ (do not modify api/, specs/, openspec/, or pwa/src/lib/api/generated/). Narrow CooksMode and RecipeDetail runtime checks to contentSchemaVersion === 3, make pwa/e2e/mock-api/routes/recipes/crud.ts reject retired ingredients and recipeInstructions PATCH fields with 409 upgradeRequired everywhere, strip v2 roles/allocation-groups/v2Remaining from pwa/e2e/mock-api/, and upgrade current-recipe.ts, cooking-step-fixture.ts (role: 'inline_quantity'), E2E specs, and Vitest fixtures to contentSchemaVersion 3. Verify with task test:unit, task typecheck, task lint:pwa, and isolated Playwright E2E for recipes, cook-mode-steps, prepared-supper, structured-package, and supper-servings-context.
```

---

## Ready-to-Execute Brief: Slice 3 (Phase 2) — Tighten PostgreSQL `content_schema_version = 3`, regenerate maps & run `task verify`

> **Why this matters (Human context):** Locks the storage boundary so PostgreSQL itself guarantees every recipe row (including newly created capture stubs) carries `content_schema_version = 3`, then proves zero dead code, boundary drift, or regressions across the full repository (`D1`).

### Scope

1. **`R4.1` · Tighten database schema, compatibility DDL & EF Core defaults to `3`**
   - **Owner:** `api/database/schema.d/010-core.sql`, `api/database/compatibility.d/140-schema-org-v3.sql`, bundled `api/database/schema.sql` & `api/database/compatibility.sql` (via `task db:bundle`), `api/src/RecipeApi/Models/Recipe.cs`, `api/src/RecipeApi/Data/Configurations/RecipeConfigurations.cs`
   - **Current:**
     - `010-core.sql` (`lines 64, 70`) and `140-schema-org-v3.sql` (`lines 5, 19`) set `DEFAULT 2` and `CHECK (content_schema_version IN (2, 3))`.
     - `Recipe.cs` (`line 112`) initializes `ContentSchemaVersion = 2`, and `RecipeConfigurations.cs` (`lines 18–21`) configures `HasDefaultValue(2)` and `content_schema_version IN (2, 3)`.
   - **Target:**
     - Update `010-core.sql` to `content_schema_version integer DEFAULT 3 NOT NULL` and `CHECK (content_schema_version = 3)`.
     - Update `140-schema-org-v3.sql` idempotently so existing databases set `ALTER COLUMN content_schema_version SET DEFAULT 3` and replace `recipes_content_schema_version_check` (`IN (2, 3)`) with `CHECK (content_schema_version = 3)`, then run `task db:bundle`.
     - Update `Recipe.cs` initializer to `= 3` and `RecipeConfigurations.cs` to `HasDefaultValue(3)` + `"content_schema_version = 3"`.
2. **`R4.2` · Regenerate repository maps, run full gates & archive OpenSpec change**
   - **Owner:** `docs/generated/*` (via `task agent:map` and `task agent:features`), `docs/design/plans/retired-format-removal-plan.md`
   - **Target:** Regenerate route/feature maps (never hand-edit `docs/generated/`), pass `test_structured_migration`, `deadcode`, `task agent:boundaries`, `task test:database`, and a single full `task verify`, then sync/archive `retire-recipe-format-v2` (with user confirmation) and archive this completed plan to `docs/archive/`.

### Verification Commands for Slice 3

```bash
task db:bundle
task migrate
python3 -B -m unittest scripts.agent.tests.test_structured_migration
npm --prefix pwa run deadcode
task agent:map
task agent:features
task agent:boundaries
task test:database
task prepare
task verify
```

### Kickoff Prompt

```text
Execute Slice 3 (R4 — Phase 2) from docs/design/plans/retired-format-removal-plan.md. Prerequisite: Slices 0, 1, 2A, 2B, and 2C are complete. Update api/database/schema.d/010-core.sql, api/database/compatibility.d/140-schema-org-v3.sql, Recipe.cs, and RecipeConfigurations.cs so content_schema_version defaults to 3 and recipes_content_schema_version_check enforces content_schema_version = 3. Run task db:bundle, task migrate, python3 -B -m unittest scripts.agent.tests.test_structured_migration, npm --prefix pwa run deadcode, task agent:map, task agent:features, task agent:boundaries, task test:database, task prepare, and task verify. Capture a fresh post-constraint exact recovery snapshot/demo baseline if dispositions changed, mark all completed slices [x] in docs/design/plans/retired-format-removal-plan.md, and stop for my approval before archiving the OpenSpec change and moving this plan to docs/archive/.
```

---

## Design SVG Coverage & Harness Backlog

- **Missing Boards:** none. No slice changes a screen, copy string, or visual interaction.
- **Stale / Ratcheted Boards (`task design:stale`, `task design:check -- --strict-caps`):** not affected (`cooks-mode-suite.svg` and `cooks-mode-journeys.svg` were already updated for v3 step cues in `schema-org-recipe-v3`).

---

## Deferred / Rethink & Already Executed

### Hold / Intentionally Retained

- **Bare-metal disaster-recovery rebuild (`POST /api/management/recipes/rebuild` with `mode: "rebuild"` & `task recipes:rebuild`):** retained intentionally. Unlike `mode: "upgrade"` (which converted v2 DB rows), `mode: "rebuild"` reconstructs PostgreSQL from raw disk `recipe.info`, v3 `recipe.json` (zero-AI fast path), and sacred `original/*` files after bare-metal loss.
- **Boundary 3 Portability (`schemaVersion: 2` library exports & `.txt` `wfs-share` `version: "2.0"`):** these are active Schema.org Recipe v3 Zero-PII / Zero-AI portable formats, not retired v2 recipe content.
- **`StructuredRecipeVocabularyHistory` (`*V2`) & `PrepareEditV2`:** active vocabulary-qualified structured edit receipts used by v3 edits.
- **Other backfill workflows** (`recipe-categorization-backfill`, `vegetarian-classification-backfill`): fill missing classification facts independently of recipe content schema version.
- **`compatibility.sql` (`compatibility.d/*`):** upgrades existing PostgreSQL schemas idempotently across releases.
- **Missing optional restore files** (import reports, grocery extras): still tolerated because a fresh install has none.
- **Derived `recipe` field on `UILocalScheduleDay`:** minor PWA cleanup unrelated to recipe content schema versions.

### Already executed

- **In-place `282/282` local Schema.org Recipe v3 upgrade (`schema-org-recipe-v3` Slice 4A):** upgraded `269` `original/*`-backed recipes and `13` `isSynthesized` recipes to strict Boundary 1 v3 (`0` `original/*` SHA-256 diffs, `100%` `recipes.id` and relational history parity, `0 ms` zero-AI `task seed` round-trip) and captured fresh local v3 exact recovery snapshot (`6462f5bf-1ae5-49c2-b423-ed749b4a672d`) and demo baseline (`a4ead541-e4bd-4fab-9779-79018d785183`).
- **v1→v2 migration & dead regex purge (`schema-org-recipe-v3` Slice 4B):** deleted `recipe-format-migration.yaml`, `MigrateRecipeFormatProcessor.cs`, `RecipeFormatMigrator.cs`, `docs/operations/recipe-format-migration.md`, `Services/CookingStepRelationships/*` (`~2,300+` LoC with tests), `recipes.ingredients` JSONB, `RetiredRecipeBackupFields`, `.txt` `wfs-share` v1 flattening, `100-recipe-content.sql` `canonical_*` rename DDL, and `"canonical_*"` recovery snapshot fallbacks.
- **Legacy v1 backup & editing retirement:** removed legacy raw-array recipe editing from API and PWA, removed legacy backup readers from `data-backup-and-recovery` OpenSpec, restricted exact recovery and demo baselines to current snapshot versions, and rejected retired `backupContentVersion` / `wfs-recipe` wrapper envelopes, pre-dish calendar exports, and serialized-string ingredients.

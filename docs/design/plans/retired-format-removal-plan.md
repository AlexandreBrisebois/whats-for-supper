# Retired format removal plan

> **Grounded in:** [North Star](../creative-direction-north-star.md), [Visual Language Reference](../visual-language-reference.md), [Everyday Household lens](../../../.agents/prompts/busy-review.md), and [Review Panelists](../../../.agents/prompts/review-panelists.md).

The application now supports only the current recipe content format and backups written by the current version. A temporary `recipe-format-migration` workflow upgrades left-behind recipes. This plan removes that temporary code once the migration is done, and tracks the loose ends.

---

## Executive Decision Guide (How to Read & Action This Plan)

- **`P0 Must-Have`:** Protects household data during the upgrade. Nothing else starts before it.
- **`P1 Should-Have`:** Removes the temporary code, and closes gaps where tests or specs still describe the retired format.
- **`P2 Nice-to-Have`:** Small cleanup that the migration makes possible.
- **`Hold / Defer`:** Intentionally not doing yet.

### How to Kick Off Any Slice

- **Bounded fix:** Point an agent at the slice's `Kickoff Prompt` (keeps `specs/` and `openspec/` untouched).
- **UX reshape:** None. No slice changes a screen.
- **Contract change:** None planned. Slice 2B changes OpenSpec behavior files and needs your approval first.

---

## Open Decisions (Options + Panel & North Star Recommendations)

### Decision 1 · `D1` When to delete the migration

- **The Decision:** Deleting it early strands any install that upgrades later, because its old recipes can no longer be converted.
- **Propositions:**
  - **Option A — Next release after all known installs have run it:** delete once you have confirmed every install, and state in the release notes that upgrades must pass through the migration release first.
  - **Option B — Keep for several releases:** safer for late upgraders, but the old parser stays in the codebase.
  - **Option C — Delete now:** smallest code, and any unmigrated recipe becomes permanently uneditable.
- **Strong Recommendation — Option A:**
  - **Panel & North Star validation:** The Brand-New User and Grandparents lenses fail Option C: a household would find recipes it cannot edit, with no recovery. Option A is enough because the workflow ships in a published image that late upgraders can still run.

### Decision 2 · `D2` The API's rejection of retired edit fields

- **The Decision:** `PATCH /api/recipes/{id}` answers `upgradeRequired` for retired fields, for current content fields on a recipe that has none, and for a serving change that skips the current-content edit path.
- **Propositions:**
  - **Option A — Keep it:** recipes that are still being captured have no current content, so the guard stays meaningful.
  - **Option B — Remove the retired fields from the contract:** cleaner, but it is a breaking contract change for little gain.
- **Strong Recommendation — Option A:**
  - **Panel & North Star validation:** An explicit refusal is honest. Silently ignoring a field would tell a household that a change was saved when it was not.

### Decision 3 · `D3` Finished-dish photo repair during restore

- **The Decision:** `BackfillFinishedDishIndicesAsync` repairs the finished-dish photo for recipes without current content. It was written for old data, but recipes still being captured also match.
- **Propositions:**
  - **Option A — Remove it after proving a test covers restore of an unfinished recipe's chosen photo:** less code in restore.
  - **Option B — Keep it:** no risk, a few lines of dead-looking code.
- **Strong Recommendation — Option A, only with that test:**
  - **Panel & North Star validation:** The seed step already copies the chosen photo for recipes it restores. The unproven case is a recipe the seed step skips, and a household would notice a lost photo choice.

---

## Prioritized Roadmap Summary

- [x] **Slice 0 · P0 Run and confirm the migration (`R0`)** — superseded by `schema-org-recipe-v3` Slice 4A (`282/282` ID-preserving v3 upgrade + fresh v3 snapshot/demo baseline)
- [x] **Slice 1A · P1 Delete the migration (`R1`)** — absorbed and completed in `schema-org-recipe-v3` Slice 4B
- [ ] **Slice 1B · P2 Finished-dish repair (`R2`)** — after Slice 0 and `D3`
- [ ] **Slice 2A · P1 Make the E2E mock reject retired edit fields (`R3`)** — can run now
- [x] **Slice 2B · P1 Bring OpenSpec in line (`R4`)** — completed via `schema-org-recipe-v3` delta spec sync & archive (`data-backup-and-recovery` legacy reader requirement removed)

---

## Wave-by-Wave Evaluation Matrix

### Wave 0 — Protect data

| ID       | Proposal                     | Household Litmus (`busy-review`)               | Panelists Signal (`review-panelists`)  | North Star Fit & Priority |
| :------- | :--------------------------- | :--------------------------------------------- | :------------------------------------- | :------------------------ |
| **`R0`** | Run and confirm the workflow | Pass: one trigger, clear list of anything left | Grandparents: every recipe still opens | **`P0 Must-Have`**        |

### Wave 1 — Remove temporary code

| ID       | Proposal             | Household Litmus (`busy-review`)   | Panelists Signal (`review-panelists`)       | North Star Fit & Priority |
| :------- | :------------------- | :--------------------------------- | :------------------------------------------ | :------------------------ |
| **`R1`** | Delete the migration | Caution: late upgraders need `D1`  | Brand-New User: fresh install is unaffected | **`P1 Should-Have`**      |
| **`R2`** | Finished-dish repair | Caution: chosen photo must survive | Mom: no silent loss after a restore         | **`P2 Nice-to-Have`**     |

### Wave 2 — Honest tests and specs

| ID       | Proposal                   | Household Litmus (`busy-review`)          | Panelists Signal (`review-panelists`)       | North Star Fit & Priority |
| :------- | :------------------------- | :---------------------------------------- | :------------------------------------------ | :------------------------ |
| **`R3`** | Mock rejects retired edits | Pass: tests cannot report a false "saved" | Systems: mock matches the real API          | **`P1 Should-Have`**      |
| **`R4`** | OpenSpec follows behavior  | Pass: no household-visible change         | Systems: specs stop requiring removed paths | **`P1 Should-Have`**      |

---

## Ready-to-Execute Brief: Slice 0 — Run and confirm the migration

> **Why this matters (Human context):** Until a recipe is converted, nobody can edit it or plan and scale its ingredients. (Operator guide `docs/operations/recipe-format-migration.md` was removed in `R1`.)

### Scope

1. **`R0` · Run on every install** (local, beta, and any other household)
   - **Current:** the workflow does not run by itself.
   - **Target:** every install reports success.
   - **Steps:**
     1. Take a backup.
     2. `POST /api/workflows/recipe-format-migration/trigger` with `{"parameters":{}}` and `X-Hearth-Secret`.
     3. Check `GET /api/workflows/instances/{instanceId}`. A failed task lists the recipe IDs it could not convert. Fix or delete them.
     4. Trigger once more. The result must be success with `migratedRecipes: 0`.
     5. Capture a new exact snapshot, demo baseline and `sync/to-disk` export. Older ones can no longer be restored.

| Install | Ran and `migratedRecipes: 0` on rerun | New snapshot and export |
| :------ | :------------------------------------ | :---------------------- |
| Local   |                                       |                         |
| Beta    |                                       |                         |

### Verification Commands for Slice 0

None in the repository. The evidence is the workflow instance result recorded in the table above.

### Kickoff Prompt

This slice is an operator step on live household data. Do it yourself; do not hand it to an agent.

---

## Ready-to-Execute Brief: Slice 1A — Delete the migration

> **Why this matters (Human context):** No household-visible change. It removes about 500 lines of old-format parsing. Requires Slice 0 complete and `D1` decided.

### Scope

1. **`R1` · Delete**
   - `api/src/RecipeApi/Workflows/recipe-format-migration.yaml`
   - `api/src/RecipeApi/Services/Processors/MigrateRecipeFormatProcessor.cs`
   - `api/src/RecipeApi/Services/Recipes/RecipeFormatMigrator.cs` (includes the legacy metadata parser, the result record and the retired grocery-state reset)
   - `api/src/RecipeApi.Tests/Services/RecipeFormatMigrationWorkflowTests.cs`
   - `api/src/RecipeApi.Tests/Services/RecipeFormatMigrationExecutionTests.cs`
   - `api/src/RecipeApi.Tests/Services/BilingualRecipeFormatMigrationTests.cs`
   - `docs/operations/recipe-format-migration.md`
2. **`R1` · Edit**
   - `Infrastructure/DependencyInjection/WorkflowServiceCollectionExtensions.cs` and `RecipeServiceCollectionExtensions.cs`: remove the two registrations.
   - `api/src/RecipeApi.Tests/Integration/CanonicalIngredientConversionPostgresTests.cs` and its `ResetToLegacyAsync` helper: the test converts an old row with the migrator before editing it. Seed current content instead, and keep the edit assertions.
   - `api/src/RestClient/07-workflow.rest`: remove block C4.
   - `docs/operations/recovery-exports.md`: remove the link to the operator guide.
3. **Guardrails**
   - Before deleting `BilingualRecipeFormatMigrationTests.cs`, check whether any assertion covers behavior that is not migration (ingredient parsing, grocery totals, the check that no offline migration operator exists). Move what does.
   - Keep `RecipeServings`, `QuantityMath`, `CookingStepRelationshipProducer`, `FoodMappingQualification` and `GroceryRowState`; other code uses them.
   - Regenerate the maps; do not edit `docs/generated/` by hand.

### Verification Commands for Slice 1A

```bash
task test:api
task test:database
task agent:map
task agent:features
task agent:boundaries
task verify -- api docs
```

### Kickoff Prompt

```text
Execute Slice 1A (R1) from docs/design/plans/retired-format-removal-plan.md. First confirm with me that the Slice 0 table is complete; stop if it is not. Delete the migration workflow, processor, migrator, their tests and the operator guide exactly as scoped, rewrite the arrange step of CanonicalIngredientConversionPostgresTests, and move any non-migration assertion before deleting a test. Do not modify specs/ or openspec/. Verify with task test:api, task test:database, task agent:map, task agent:features, task agent:boundaries and task verify -- api docs. Draft release notes that name the migration release as a required upgrade step. When verified, mark this slice [x] in docs/design/plans/retired-format-removal-plan.md and note the verification summary.
```

---

## Ready-to-Execute Brief: Slice 1B — Finished-dish repair

> **Why this matters (Human context):** A household's chosen finished-dish photo must survive a restore. See `D3`.

### Scope

1. **`R2`**
   - **Owner:** `api/src/RecipeApi/Services/Management/ManagementRestoreService.cs`, `api/src/RecipeApi/Models/SeedResult.cs`, `api/src/RecipeApi.Tests/Services/Management/ManagementRestoreServiceTests.cs`
   - **Current:** restore rereads `recipe.info` for every recipe without current content and reapplies the finished-dish index.
   - **Target:** a test proves the chosen photo survives restore of an unfinished recipe without this step; then the step and its `FinishedDishIndicesBackfilled` result are removed. If the test cannot pass without it, keep the step and close the slice.

### Verification Commands for Slice 1B

```bash
task test:api
task test:database
```

### Kickoff Prompt

```text
Execute Slice 1B (R2) from docs/design/plans/retired-format-removal-plan.md using TDD. First write a restore test for an existing recipe without current content whose recipe.info selects a finished-dish photo, including the case where the seed step skips that recipe. Remove BackfillFinishedDishIndicesAsync and its result field only if the test passes without it; otherwise keep it. Do not modify specs/ or openspec/. Verify with task test:api and task test:database. When verified, mark this slice [x] in docs/design/plans/retired-format-removal-plan.md and note the outcome.
```

---

## Ready-to-Execute Brief: Slice 2A — Mock rejects retired edit fields

> **Why this matters (Human context):** A browser test can currently report a save that the real API refuses.

### Scope

1. **`R3`**
   - **Owner:** `pwa/e2e/mock-api/routes/recipes/crud.ts` (the `PATCH` handler), plus any spec or fixture that relies on it
   - **Current:** for recipes outside the structured-editor scenarios, the mock accepts `ingredients` and `recipeInstructions`.
   - **Target:** it returns the same `409` `upgradeRequired` response as `RecipeMutationService`. Affected fixtures use current-format recipes (`contentSchemaVersion: 2`).

### Verification Commands for Slice 2A

```bash
task test:unit
task test:e2e -- <affected-specs>
task verify -- pwa
```

### Kickoff Prompt

```text
Execute Slice 2A (R3) from docs/design/plans/retired-format-removal-plan.md using TDD. Match the mock PATCH handler in pwa/e2e/mock-api/routes/recipes/crud.ts to RecipeMutationService.UpdateRecipe: reject ingredients and recipeInstructions with 409 upgradeRequired. Move any dependent fixture to contentSchemaVersion 2. Do not change the API or specs/. Verify with task test:unit, task test:e2e for the recipe editing and cook mode specs, and task verify -- pwa. When verified, mark this slice [x] in docs/design/plans/retired-format-removal-plan.md and note the verification summary.
```

---

## Ready-to-Execute Brief: Slice 2B — Bring OpenSpec in line

> **Why this matters (Human context):** The main specs still require behavior that was deliberately removed, so a later agent could put it back.

### Scope

1. **`R4`**
   - **Owner:** `openspec/specs/` through an OpenSpec change
   - **Confirmed drift in `data-backup-and-recovery`:** "Legacy backup with retired category populates meal types", "Serialized ingredient array", and the `category` fallback mentioned under "Unbacked-up metadata without classification facts".
   - **To check:** the rest of `data-backup-and-recovery` for older snapshot versions, pre-dish calendar exports and startup migration; and `demo-household`, `recipe-editing`, `cooking`, `grocery-shopping`, `supper-servings`, `recipe-capture` for legacy recipe editing and startup upgrade wording.
   - **Target:** specs state current-format-only behavior and the manual migration workflow. After Slice 1A, remove the workflow wording.
   - **Gate:** your approval, because this modifies specification files.

### Verification Commands for Slice 2B

Use the OpenSpec CLI validation that the `openspec-propose` skill runs.

### Kickoff Prompt

```text
/openspec-propose retired-format-support: record that only current recipe content (contentSchemaVersion 2) and current-version backups are supported, per Slice 2B (R4) in docs/design/plans/retired-format-removal-plan.md. Sweep the listed main specs for requirements that still promise older formats and write delta specs for them. Describe behavior the code already has; change no code. Stop for my review before syncing or archiving. When accepted, mark this slice [x] in the plan.
```

---

## Design SVG Coverage & Harness Backlog

- **Missing Boards:** none. No slice changes a screen.
- **Stale / Ratcheted Boards:** not affected.

---

## Deferred / Rethink & Already Executed

### Hold

- **Other backfill workflows** (`recipe-categorization-backfill`, `vegetarian-classification-backfill`): they fill missing classification and were not deprecated by this work. Decide separately.
- **`compatibility.sql`:** upgrades existing database schemas. Unrelated to recipe content format.
- **`ingredients` as an array in `recipe.json`:** still read on restore. It is also a schema.org alias that imported recipes can use.
- **Retired health-field stripping and the share bundle's `category` fallback:** these protect stored metadata and shared recipe files, which are not backups.
- **Missing optional restore files** (import reports, grocery extras): still tolerated, because a new install has none.
- **Derived `recipe` field on `UILocalScheduleDay`:** minor PWA cleanup, unrelated to the migration.

### Already executed

- Startup migration replaced by the manual `recipe-format-migration` workflow.
- Legacy recipe editing removed from the API and PWA.
- Exact recovery and demo baselines accept only the current snapshot version.
- Restore rejects pre-dish calendar exports and serialized-string ingredients, and ignores `category`.
- Superseded servings backfill removed.

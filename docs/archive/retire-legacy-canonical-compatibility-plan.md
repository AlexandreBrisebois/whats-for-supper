# Retire Legacy `canonical_*` Compatibility Shims

> **Grounded in:** [North Star](../design/creative-direction-north-star.md), [Visual Language Reference](../design/visual-language-reference.md), [Everyday Household lens](../../.agents/prompts/busy-review.md), and [Review Panelists](../../.agents/prompts/review-panelists.md).

---

## Executive Decision Guide (How to Read & Action This Plan)

- **`P0 Must-Have`:** Fixes blocked tasks, dishonest state, or dead ends during real household moments.
- **`P1 Should-Have`:** Removes everyday coordination friction and partial-save ambiguity.
- **`P2 Nice-to-Have`:** Internal modularity and quiet polish.
- **`Hold / Defer`:** Intentionally deferred with rationale recorded below.

### How to Kick Off Any Slice

- **Bounded fix:** Point an agent at the slice's `Kickoff Prompt` (keeps `specs/` and `openspec/` untouched).
- **UX reshape:** Author/update paired `*-suite.svg` and `*-journeys.svg` boards first (`task design:check` + `task design:render -- --changed`), then promote via `/openspec-propose`.
- **Contract change:** Run `/openspec-propose` + update `specs/openapi.yaml` + regenerate client before code edits.

---

## Open Decisions (Options + Panel & North Star Recommendations)

### Decision 1 · `W1.1` Timing Gate for Retiring the Database Rename Compatibility Block

- **The Decision:** When should we remove the idempotent `canonical_content` / `canonical_recipe_operations` / `guard_canonical_recipe_content` rename-and-drop migration block from `api/database/compatibility.d/100-recipe-content.sql`?
- **Propositions:**
  - **Option A — Retire after every deployed environment runs `task migrate` once:** Confirm production and staging databases have `recipes.structured_content`, `structured_recipe_operations`, and `structured_recipe_content_guard` installed, then replace the rename block with plain `CREATE TABLE IF NOT EXISTS structured_recipe_operations` / `ALTER TABLE recipes ADD COLUMN IF NOT EXISTS structured_content`.
  - **Option B — Keep indefinitely:** Leave the `DO $$` rename-and-drop block in `compatibility.d/100-recipe-content.sql` permanently.
  - **Option C — Drop immediately:** Remove the rename block before production has migrated.
- **Strong Recommendation — Option A:**
  - **Panel & North Star validation:** _Quiet Dependability_ requires zero-downtime upgrades on existing household servers (Option C would break unmigrated instances), while _Modularity & Hygiene_ favors removing transitional migration shims once the rollout is complete rather than carrying dead DDL checks forever (Option B).

### Decision 2 · `W1.2` Timing Gate for Retiring Recovery Snapshot Legacy Key Fallback

- **The Decision:** When should we remove the legacy `"canonical_content"` / `"canonical_recipe_operations"` fallback readers in `RecoverySnapshotReader.cs` and `RecoverySnapshotStager.cs`?
- **Propositions:**
  - **Option A — Retire after fresh post-rename recovery snapshots and demo baselines are captured:** Verify operators have captured new exact recovery snapshots (and refreshed any persisted demo baseline) under the `structured_*` schema, then remove the legacy fallback branches and their fallback unit test.
  - **Option B — Keep indefinitely:** Maintain dual-key snapshot table/column reading forever.
- **Strong Recommendation — Option A:**
  - **Panel & North Star validation:** _Honest Recovery_ means operators should not lose access to pre-upgrade backups mid-rollout, so the fallback stays until fresh snapshots are in place. Once superseded, removing dual-key logic keeps `RecoverySnapshotReader` and `RecoverySnapshotStager` single-path and easy to audit.

---

## Prioritized Roadmap Summary

- [x] **Slice 1A · P2 Retire DB `canonical_*` Rename Migration (`W1.1`)** — Removed the transitional `DO $$` rename/drop block from `100-recipe-content.sql` and re-bundled `compatibility.sql` in `schema-org-recipe-v3` Slice 4B.
- [x] **Slice 1B · P2 Retire Recovery Snapshot Legacy Key Fallback (`W1.2`)** — Removed `"canonical_content"` / `"canonical_recipe_operations"` fallback branches in `RecoverySnapshotReader.cs` and `RecoverySnapshotStager.cs` (and updated `OnlineRecoveryPostgresTests.Structured.cs`) after `Slice 4A` captured fresh v3 snapshots (`6462f5bf-1ae5-49c2-b423-ed749b4a672d`) and demo baseline (`a4ead541-e4bd-4fab-9779-79018d785183`).

---

## Wave-by-Wave Evaluation Matrix

### Wave 1 — Post-Upgrade Compatibility Retirement

| ID         | Proposal                                                                                | Household Litmus (`busy-review`)                                                            | Panelists Signal (`review-panelists`)                                                                  | North Star Fit & Priority                              |
| :--------- | :-------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------ | :----------------------------------------------------------------------------------------------------- | :----------------------------------------------------- |
| **`W1.1`** | Remove idempotent `canonical_*` → `structured_*` DDL rename block                       | Pass — once deployed DBs have run `task migrate`, household upgrades stay zero-downtime.    | Ring 1 (Architecture): removes transitional DDL branching; Ring 2 (Ops): safe after 1 migration cycle. | **`P2 Nice-to-Have`** _(Quiet Dependability)_          |
| **`W1.2`** | Remove legacy `"canonical_content"` / `"canonical_recipe_operations"` snapshot fallback | Pass — after fresh backups are captured, exact restore stays deterministic and single-path. | Ring 1 (Recovery): eliminates dual-key validation branches; Ring 2 (Safety): gate on fresh snapshot.   | **`P2 Nice-to-Have`** _(Honest, Single-Path Recovery)_ |

---

## Ready-to-Execute Brief: Slice 1A — Retire DB `canonical_*` Rename Migration

> **Why this matters (Human context):** Keeps home-server database migrations concise and free of obsolete `canonical_*` DDL once every deployed PostgreSQL instance has been upgraded at least once (Decision 1, Option A). **Pre-flight gate:** Do not execute until all target deployments have run `task migrate` on the `structured_*` schema.

### Scope

1. **`W1.1` · Simplify `100-recipe-content.sql` and re-bundle SQL**
   - **Owner:** `api/database/compatibility.d/100-recipe-content.sql`, `api/database/compatibility.sql` (generated via `task db:bundle`)
   - **Current:** Contains `DROP TRIGGER IF EXISTS canonical_recipe_content_guard`, `DROP FUNCTION IF EXISTS guard_canonical_recipe_content()`, and `ALTER TABLE ... RENAME` blocks for `canonical_content`, `canonical_recipe_operations`, and its constraints.
   - **Target:** Remove the `canonical_*` drop/rename blocks, leaving only idempotent `structured_content`, `food_mapping_evidence`, `structured_recipe_operations`, `recipe_file_publications`, `guard_structured_recipe_content()`, and `structured_recipe_content_guard`. Re-run `task db:bundle` to regenerate `api/database/compatibility.sql`.

### Verification Commands for Slice 1A

```bash
task db:bundle
task migrate
task test:database
python3 -B -m unittest scripts.agent.tests.test_structured_migration
```

### Kickoff Prompt

```text
Execute Slice 1A (W1.1) from docs/design/plans/retire-legacy-canonical-compatibility-plan.md.
Pre-condition: confirm all target deployments have already migrated to structured_content / structured_recipe_operations.
1. Remove the transitional canonical_* drop/rename blocks from api/database/compatibility.d/100-recipe-content.sql while keeping the idempotent structured_* definitions and guard_structured_recipe_content() trigger intact.
2. Run `task db:bundle` to regenerate api/database/compatibility.sql.
3. Verify with `task migrate`, `task test:database`, and `python3 -B -m unittest scripts.agent.tests.test_structured_migration`.
When verified, mark Slice 1A [x] in docs/design/plans/retire-legacy-canonical-compatibility-plan.md and note the verification summary.
```

---

## Ready-to-Execute Brief: Slice 1B — Retire Recovery Snapshot Legacy Key Fallback

> **Why this matters (Human context):** Keeps exact backup validation and staging single-path once operators have captured fresh post-rename snapshots and demo baselines (Decision 2, Option A). **Pre-flight gate:** Do not execute until operators no longer need to restore pre-rename snapshots containing `"canonical_content"` or `"canonical_recipe_operations"`.

### Scope

1. **`W1.2` · Remove legacy snapshot fallback branches and update recovery test**
   - **Owner:** `api/src/RecipeApi/Services/Recovery/RecoverySnapshotReader.cs`, `api/src/RecipeApi/Services/Recovery/RecoverySnapshotStager.cs`, `api/src/RecipeApi.Tests/Integration/OnlineRecoveryPostgresTests.Structured.cs`
   - **Current:** `RecoverySnapshotReader.cs` accepts legacy `"canonical_recipe_operations"` in `manifest.Tables`, `dispositions.json`, and `ValidateSnapshotVocabularyRows`, and falls back to `"canonical_content"` on `recipes` rows; `RecoverySnapshotStager.cs` falls back to `JsonCol("canonical_content")`.
   - **Target:** Require `"structured_recipe_operations"` and `"structured_content"` directly without `"canonical_*"` fallbacks, and update `OnlineRecoveryPostgresTests.Structured.cs` accordingly.

### Verification Commands for Slice 1B

```bash
task test:api
task test:database
```

### Kickoff Prompt

```text
Execute Slice 1B (W1.2) from docs/design/plans/retire-legacy-canonical-compatibility-plan.md.
Pre-condition: confirm fresh post-rename recovery snapshots and demo baselines have been captured and old canonical_* backups are no longer needed.
1. Remove the legacy "canonical_recipe_operations" and "canonical_content" fallback branches from RecoverySnapshotReader.cs and RecoverySnapshotStager.cs.
2. Update OnlineRecoveryPostgresTests.Structured.cs to remove the legacy fallback assertion (keeping strict structured_* snapshot verification).
3. Verify with `task test:api` and `task test:database`.
When verified, mark Slice 1B [x] in docs/design/plans/retire-legacy-canonical-compatibility-plan.md and note the verification summary.
```

---

## Design SVG Coverage & Harness Backlog

- **Missing Boards:** None (pure backend/database compatibility cleanup with no UI surface changes).
- **Stale / Ratcheted Boards (`task design:stale`, `task design:check -- --strict-caps`):** None.

---

## Deferred / Rethink & Already Executed

- **Group 1 Cleanup (Already Executed):** Regenerated `docs/generated/route-map.md`, updated `docs/operations/exact-recovery.md` to `structured_recipe_operations`, and cleaned up remaining `canonical` test locals/descriptions in `pwa/` and `api/src/RecipeApi.Tests/`.
- **Core `canonical` → `structured` / `IsNormalized` / `TryGetStandardName` Rename (Already Executed):** Renamed schema, compatibility migration, EF mappings, recovery snapshot writers, math/grocery helpers, migration test (`test_structured_migration.py`), and API test suites.

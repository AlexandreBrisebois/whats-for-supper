# Tasks

## Swarm Execution and Sequence Guide

- **Position in sequence:** Change **2 of 3** (`unify-supper-plan-model` archived → `supper-dishes` → commit & archive → `hosting-occasion-voting`).
- **Prerequisite:** `unify-supper-plan-model` is committed and archived (`ScheduleDayDto` exposes `plan.kind = meal` with `dishes[]`, `PlannerSlot` carries `plan` and `occurrenceId`, and PWA readers use `headlineDish(plan)`).
- **Wave structure for `/swarm`:**
  - **Slice 1** (Tracer bullet: DB + `SupperDishes` + `PUT`/`DELETE` contract + Groceries + Planner inline dish list) establishes the schema, generated client and mock foundation. Within Slice 1, once 1.1–1.2 (contract + generated client + API) land, PWA Planner UI + `mock-api.ts` can run in a separate worker share.
  - **Slices 2, 3, 4 and 5** depend on Slice 1:
    - Slices **2** (Add-or-Replace in Recipes/Chooser/Planner Search) and **5** (Backend Lifecycle, Search/Voting readers, Backups/Snapshots & User Guide) touch disjoint application layers and can run concurrently once Slice 1 lands, except where Slice 3 shares `usePlannerSlotActions.ts` / `ScheduleService`.
    - Slice **3** (Moves, Swaps, Non-Cooking Overwrites & Partly-Prepared Defer) and Slice **4** (Tonight, Parallel Cook Mode & Dreaming Finalization) run cleanly in sequence or with isolated backend/PWA shares after contract generation in 4.1.
  - **Slice 6** (`DROP COLUMN calendar_events.recipe_id`) runs **strictly after Slices 1–5 are green**, so `dotnet build` proves zero remaining `CalendarEvent.RecipeId` readers.
- **Commit boundary:** Run Slice 7 (`task test:smoke -- --isolated`, `task prepare` if needed, `task verify`), commit, and archive `supper-dishes` (`openspec archive supper-dishes`) before starting `hosting-occasion-voting`.

## 1. Tracer Bullet: Storage, Writer, Dish Endpoints, Groceries and Planner Inline Management

**Outcome and scenarios:**

- `supper-dishes`: "Hold a supper as an ordered list of dishes", "Default a dish's role and initial headline from its recipe", "Change dishes only on suppers that are still ahead", "Keep a headline after removing a dish or choosing Show first", "Publish dish changes like an assignment", "Show the headline with a quiet dish line in Planner", "Manage a supper's dishes inline in Planner", "Keep a meal day's Planner options at the meal level" (sheet copy & clear label), "Make dish management accessible".
- `grocery-shopping`: "Derive grocery needs from recipe-bearing entries in the selected week" ("Meal with a side and a dessert").

**Owners and boundaries:**

- Database & API: `api/database/schema.sql`, `api/database/compatibility.sql` (`supper_dishes` table + reconciling backfill), `Models/SupperDish.cs`, `Data/RecipeDbContext.cs`, `Services/SupperServingsService.cs` (`BeginAsync` lock list), `Services/ScheduleService.Dishes.cs` (`SupperDishes` writer with dual-write), `Services/ScheduleService.cs` (`SupperPlan.From` reading dishes), `Services/ScheduleService.Removal.cs` (`PlanToken` fingerprint), `Controllers/ScheduleController.cs`, `Services/GroceryRecomputeService.cs`, `Services/SupperProjectionInputs.cs`.
- Contract & client: `specs/openapi/paths/schedule.yaml` (`PUT` and `DELETE` `/api/schedule/day/{date}/dishes/{recipeId}`), `specs/openapi/schemas/schedule.yaml` (`UpsertSupperDishDto`, `DishPreparationDto`, `SupperDishDto.preparation`, `dishes` `maxItems` lifted), `pwa/src/lib/api/generated/`.
- PWA & mocks: `pwa/src/lib/api/planner.ts`, `pwa/src/store/weekStore.ts` (optimistic dish add/remove/`Show first`, `409` re-read), `pwa/src/app/(app)/planner/_components/PlannerDayCard.tsx`, `PlannerDayMealBody.tsx`, `pwa/src/components/planner/PlanningPivotSheet.tsx`, `pwa/src/locales/{en,fr}/common.json`, `pwa/e2e/mock-api.ts`.

**Dependencies:** prerequisite only.

**Acceptance boundary:** `task test:database`, `task test:api`, `task gen:client:check`, `task check:contracts`, `task typecheck`, `task test:unit`, `task test:e2e`.

- [x] 1.1 Define the OpenAPI contract (`PUT` with `{ occurrenceId, headline? }`, `DELETE` with `?occurrenceId=`, `DishPreparationDto` `{ preparedOn, preparedAtUtc }`, lifted `maxItems`), bundle and run `task gen:client`, and confirm `task gen:client:check` and `task check:contracts`.
- [x] 1.2 Add failing database and API tests:
  - `supper_dishes` creation, reconciling backfill (including roll-forward reconciliation when `recipe_id` changed or became null), and `ON DELETE CASCADE`;
  - adding Caesar Salad (`Sides`) and Tiramisu (`Dessert`) to Lasagna returns `[Lasagna, Caesar Salad, Tiramisu]`; Bruschetta (`Appetizer`) orders as `[Lasagna, Bruschetta, Caesar Salad, Tiramisu]`;
  - Eggs Benedict (`Breakfast` → `main`) + Shakshuka (`Supper` → `main`) keeps Eggs Benedict first; Caesar Salad (`side`) + Curry (`main`) promotes Curry to headline; `headline: true` promotes Shakshuka to headline;
  - removing the headline promotes the next `main`, else the next dish in course order; removing the last dish returns `409`;
  - repeated add or `headline: true` on the current headline is a no-op without a revision bump; past, Cooked, fully prepared, empty, non-cooking or stale-`occurrenceId` requests return `409`; partly prepared supper still accepts an added dish;
  - week groceries scale all three dishes to the date's portions.

  Run `task test:database` and `task test:api` and observe red.

- [x] 1.3 Implement the table, reconciling backfill, `SupperServingsService.BeginAsync` lock inclusion, `SupperDishes` writer, `PUT`/`DELETE` endpoints with `RefreshCommittedWeekAsync` + `PublishFillTheGapInvalidatedAsync`, `PlanToken` dish fingerprint, and grocery dish iteration. Run `task test:database`, `task test:api` and `task check:contracts` until green.
- [x] 1.4 Add failing PWA unit and Playwright tests (plus stateful `mock-api.ts` dish handlers):
  - collapsed `with …` / `avec …` disclosure row (`>= 48 CSS px`, 1-line clamp, `aria-expanded`, hidden for 1-dish days);
  - flat expanded list (headline marked `Shown first`, no role headings or pills, one day expanded at a time, read-only on past/prepared days, `Show first` and `Remove` with dish-named labels);
  - removing the second dish of a 2-dish day collapses the card and returns focus to `edit-recipe-button`;
  - `PlanningPivotSheet` multi-dish heading/subtitle (`Change supper plans` / `Choose how to replace or clear this meal`) and `Clear <Day>'s meal (<n> dishes)`;
  - Playwright E2E expanding Saturday, removing a side, using `Show first` on a second main, and passing `assertCookbookVisualA11y` AA/AAA at 320 CSS px and 200% text.

  Observe red with `task test:unit`, then implement the Planner components, store mutations, locale copy and mock handlers. Run `task typecheck`, `task test:unit`, `task check:contracts` and `task test:e2e` until green.

## 2. Role-Smart Add vs. Replace Across Recipe Detail, Day Chooser and Planner Search

**Outcome and scenarios:**

- `supper-dishes`: "Keep a meal day's Planner options at the meal level" (Search/Suggestions routing), "Offer role-smart add or replace when planning onto an occupied meal date".
- `meal-assignment`: all scenarios of "Enter recovery before replacing an occupied Planner day".

**Owners and boundaries:**

- Shared add-or-replace sheet component under `pwa/src/components/recipes/` (`Add to <Day>'s supper` / `Replace <Day>'s supper`, role-priority helper from `recipe.mealTypes`, already-in-meal state).
- `pwa/src/components/recipes/PlanningDayChooser.tsx` (dish-line secondary text, `Add or replace` cue, past/prepared guards).
- `pwa/src/app/(app)/recipes/experience/useRecipesPlanningTarget.ts`, `useRecipesSlotAssignment.ts`, `recipesDetailPlanningProps.ts`, `RecipesModalsSurface.tsx`.
- `pwa/src/app/(app)/planner/_components/usePlannerSlotActions.ts`, `usePlannerReplacementActions.ts`, `PlannerOverlays.tsx`, and `pwa/src/components/home/command-center/useTonightRecoveryFlow.ts` (non-`main` picks open Add-primary choice; `main` picks keep direct replacement recovery).

**Dependencies:** Slice 1 complete.

**Acceptance boundary:** `task typecheck`, `task test:unit`, `task test:e2e`, `task check:contracts`.

- [x] 2.1 Add failing unit and Playwright tests:
  - Recipe Detail / `PlanningDayChooser` onto an occupied `meal` day: Tiramisu (`Dessert`) shows `Add to Saturday's supper` primary / `Replace Saturday's supper` secondary; Roast Chicken (`Supper` → `main`) shows `Replace Saturday's supper` primary / `Add to Saturday's supper` secondary;
  - Planner `Options → Search` and `Options → Suggestions` on an occupied day: Roast Chicken (`main`) goes straight to replacement recovery with zero extra sheet; Caesar Salad (`Sides`) opens `Add to Saturday's supper` primary / `Replace Saturday's supper` secondary;
  - `PlanningDayChooser` shows `Lasagna · with Caesar Salad` on multi-dish days and does not offer `Add` on past or fully prepared days;
  - planning a recipe already in Saturday's meal informs the user, offers to open Saturday, and saves nothing;
  - 320 CSS px and 200% text wrapping on French `Ajouter au souper de mercredi` / `Remplacer le souper de mercredi`.

  Observe red with `task test:unit`.

- [x] 2.2 Implement the role-smart add-or-replace sheet and wire Recipe Detail, `PlanningDayChooser`, Planner Search/Suggestions and Home replacement. Run `task typecheck`, `task test:unit`, `task check:contracts` and `task test:e2e` until green.

## 3. Whole-Meal Moves, Swaps, Non-Cooking Overwrites and Partly Prepared Defer

**Outcome and scenarios:**

- `supper-dishes`: "Move every dish with its supper", "Name the whole meal when it moves or is cleared".

**Owners and boundaries:**

- API: `api/src/RecipeApi/Services/ScheduleService.cs` (`SwapInternalAsync`, `AssignRecipeAsync` Sunday carry-forward, `ValidateDayAsync` `replaceRecipe`, `RemoveRecipeAsync`), `ScheduleService.Tomorrow.cs` (including `sourceNonCooking` / `Skipped` new-entry branch), `ScheduleService.Defer.cs` (`CopyTo` / `MoveDishesToNewEntryAsync` + prepared-dish `reset`/`preserve` `LastCookedDate` recalculation), `ScheduleService.Removal.cs` (prepared-dish `LastCookedDate` recalculation).
- PWA & mocks: `pwa/src/app/(app)/planner/_components/usePlannerSlotActions.ts` (open `CookedDeferConfirmSheet` when any dish is prepared), `pwa/src/components/planner/CookedDeferConfirmSheet.tsx`, move/drag labels (`Lasagna + <n> dishes`), `pwa/e2e/mock-api.ts`.

**Dependencies:** Slice 1 complete (coordinate `usePlannerSlotActions.ts` with Slice 2).

**Acceptance boundary:** `task test:api`, `task typecheck`, `task test:unit`, `task test:e2e`, `task check:contracts`.

- [x] 3.1 Add failing API, unit and Playwright tests:
  - same-week drag/swap of a 3-dish supper onto an empty day, onto Tacos, and onto Order In carries all 3 dishes and leaves no orphaned dishes on Order In;
  - Move to Tomorrow (both in-place shift and leaving Order In behind) and Save for Next Week (both in-place and leaving Order In behind) carry all 3 dishes;
  - Sunday `AssignRecipeAsync` carry-forward moves all dishes to Monday, and `ValidateDayAsync` (`replaceRecipe: true`) clears all dishes and recalculates `LastCookedDate` for any prepared dish;
  - `Save for Next Week` on Saturday with Tiramisu prepared Friday and Lasagna unprepared opens `CookedDeferConfirmSheet`: `preserve` keeps Tiramisu prepared; `reset` clears preparation and recalculates Tiramisu's `LastCookedDate`;
  - move confirmations and drag labels read `Lasagna + 2 dishes` (`Lasagna + 2 plats`).

  Observe red with `task test:api` and `task test:unit`.

- [x] 3.2 Implement `SupperDishes` integration across swap, Tomorrow, Defer, `ValidateDayAsync`, `RemoveRecipeAsync` and `AssignRecipeAsync`, plus the PWA labels, partly-prepared defer trigger and mock-API move parity. Run `task test:api`, `task typecheck`, `task test:unit`, `task check:contracts` and `task test:e2e` until green.

## 4. Tonight, Parallel Cook Mode, Dish Completion and Overnight Finalization

**Outcome and scenarios:**

- `supper-dishes`: "Cook a meal dish by dish", "Show the whole meal on Home Tonight".
- `cooking`: "Switch between a supper's dishes while cooking", "Show what is left after cooking a dish", "Let several people cook one supper's dishes at once", "Finish cooking the captured planned occurrence".
- `planning-lifecycle`: "Finalize only overdue planned or locked recipe assignments" ("Side never marked cooked").

**Owners and boundaries:**

- Contract & client: `specs/openapi/schemas/recipes.yaml` (`IngredientProjection.dishPreparation`, `PrepareSupperResult` `dishPreparation` + `alreadyPrepared` + nullable `preparation`), `pwa/src/lib/api/generated/`.
- API: `api/src/RecipeApi/Services/IngredientProjectionService.cs`, `ScheduleService.Preparation.cs`, `ScheduleService.cs` (`FinalizeOverdueMealsAsync`, `RecalculateLastCookedDateAsync`), `Services/Processors/ReconcileRecipeRotationProcessor.cs`.
- PWA & mocks: `pwa/src/store/weekStore.ts` (`confirmPreparation` per dish vs. whole supper), `pwa/src/components/home/TonightMenuCard.tsx` and `command-center/*`, `pwa/src/components/planner/CooksMode.tsx` and `cooks-mode/*` (`CooksModeHeroHeader.tsx`, `useCooksModeCompletionAndIssues.ts`, `CooksModeOverlays.tsx`), `pwa/e2e/mock-api.ts`.

**Dependencies:** Slice 1 complete.

**Acceptance boundary:** `task gen:client:check`, `task check:contracts`, `task test:api`, `task typecheck`, `task test:unit`, `task test:e2e`.

- [x] 4.1 Extend `IngredientProjection` and `PrepareSupperResult` in `specs/openapi/schemas/recipes.yaml`, run `task gen:client`, and confirm `task gen:client:check` and `task check:contracts`.
- [x] 4.2 Add failing API tests:
  - `IngredientProjectionService` returns scaled lines and `dishPreparation` for a non-headline side/dessert;
  - three cooks open Lasagna, Caesar Salad and Tiramisu simultaneously; completing Caesar Salad (or adding Garlic Bread) does not invalidate Lasagna's or Tiramisu's completion;
  - completing Tiramisu on Friday sets `Tiramisu.LastCookedDate = Friday`, returns `preparation = null` and `dishPreparation.preparedOn = Friday`, and completing Lasagna on Saturday writes the supper's `Cooked` status and `SupperPreparation`;
  - a second completion of Tiramisu returns `alreadyPrepared = true` without writing;
  - `FinalizeOverdueMealsAsync` after Saturday records unmarked Lasagna and Caesar Salad on Saturday, preserves Tiramisu's Friday preparation, and updates `LastCookedDate` and `ReconcileRecipeRotationProcessor` cooldown for sides and mains alike.

  Observe red with `task test:api`, then implement the server changes until `task test:api` is green.

- [x] 4.3 Add failing PWA unit and Playwright tests (and update `mock-api.ts` projection/prepare handlers):
  - Tonight shows dish rows in course order with `Prepared <Day>`, and `Cook` opens the first unprepared dish;
  - `Dishes · <n>` (`Plats · <n>`, hidden for 1-dish and undated cooking) marks the open dish with `aria-current="true"` and text, preserves step position (`plannerStore.cookProgress`) and per-recipe ingredient checks (`gathered`) across switches, keeps member `cookingViewMode`, and reflows at 320 CSS px / 200% text alongside `Edit step` and `View Original`;
  - completing a dish with siblings remaining opens what-is-left + `Leave for now`; `alreadyPrepared: true` shows `<Dish> is already cooked`;
  - completing a dish removed on another phone calls undated `markCooked(recipeId)`, explains `<Dish> was removed from <Day>'s supper`, and offers remaining dishes or `Leave for now` without entering a `409` review loop.

  Observe red with `task test:unit`, then implement Tonight and Cook mode changes. Run `task typecheck`, `task test:unit`, `task check:contracts` and `task test:e2e` until green.

## 5. Recipe Lifecycle, Search/Voting Readers, Backups/Snapshots and User Guide

**Outcome and scenarios:**

- `supper-dishes`: "Keep voting and automatic planning to the headline", "Remove a purged recipe from every supper", "Keep dishes through backup, restore and demo reset".
- `recipe-recycle-bin`: "Reject soft-delete when recipe is assigned to active planner slots" ("Reject deletion of a planned side").

**Owners and boundaries:**

- API: `Services/Recipes/RecipeLifecycleService.cs` (`DeploymentCalendar` today + any-dish check), `Services/RecipePurgeService.cs` (dish removal, headline promotion, empty-supper delete, week grocery recompute), `Services/RecipeSearchService.cs`, `Services/RecipeSearchFilterMaterializer.cs`, `Services/DiscoveryService.cs`, `Services/SmartDefaultsReader.cs`, `Services/VotingSession.cs`, `Services/ScheduleService.cs` (`CloseRoundInTransactionAsync`, `FillTheGapAsync`), `Services/SupperProjectionInvalidation.cs`, `Services/SupperServingsService.cs` (`Version`), `Services/RecipeStartupMigrator.cs`, `Services/RecoverySnapshotService.cs` (`Tables`), `Services/RecoverySnapshotService.Demo.cs` (`DemoClearTables`, `CurrentDemoDispositions`), `Services/Management/ManagementBackupService.cs` (`supper-dishes.json`), `Services/Management/ManagementRestoreService.cs` and `Services/ManagementService.Calendar.cs` (restore `supper-dishes.json` and legacy `calendar-events.json` `recipeId` DTO fallback).
- Docs: `docs/user-guide.md` (multi-dish planning, role-smart add vs. replace, make-ahead and multi-phone cooking).

**Dependencies:** Slice 1 complete (coordinate `ScheduleService.cs` / `SupperServingsService.cs` if running parallel to Slices 3–4).

**Acceptance boundary:** `task test:database`, `task test:api`, `task check:contracts`.

- [x] 5.1 Add failing API and database tests:
  - soft-deleting a side planned on deployment-local today (including late evening when UTC is already tomorrow) returns `409` `RECIPE_ASSIGNED_TO_PLANNER`;
  - purging Caesar Salad (a side on Saturday, sole dish on Monday) keeps Saturday, recomputes Saturday's groceries without Caesar Salad, and removes Monday's supper;
  - Close Voting, `SmartDefaultsReader`, `DiscoveryService`, `VotingSession`, `FillTheGapAsync` and `RecipeSearchService` treat any planned dish as planned that week while writing only headlines;
  - `SupperProjectionInvalidation` and `GroceryRecomputeService.RecomputeForFoodAsync` find weeks where an edited recipe is a non-headline dish;
  - `RecoverySnapshotService` capture/restore and Demo reset handle `supper_dishes`; `ManagementBackupService` / `ManagementRestoreService` round-trip multi-dish suppers and restore a legacy pre-dish `calendar-events.json` backup as single `main` dishes.

  Observe red with `task test:api` and `task test:database`.

- [x] 5.2 Migrate all listed readers/services onto `supper_dishes` and update `docs/user-guide.md` (matching EN/FR locale strings). Confirm with `if command -v rg >/dev/null 2>&1; then rg -n "\.RecipeId\b" api/src/RecipeApi --glob '*.cs'; else grep -rn -E "\.RecipeId\b" api/src/RecipeApi --include='*.cs'; fi` that only `CalendarEvent.cs`, `RecipeDbContext.cs`, `SupperDishes` dual-write and legacy restore DTOs still reference `CalendarEvent.RecipeId`. Run `task test:api`, `task test:database` and `task check:contracts` until green.

## 6. Retire `calendar_events.recipe_id`

**Outcome and scenarios:** every scenario in Slices 1–5 passes with `supper_dishes` as the sole storage and model authority for a supper's recipes.

**Owners and boundaries:**

- `api/database/compatibility.sql` and `api/database/schema.sql`: rewrite `calendar_events_non_cooking_check` without `recipe_id IS NULL`, drop `idx_calendar_events_recipe_id`, assert via `DO $$ … RAISE EXCEPTION` that every `calendar_events` row with `recipe_id IS NOT NULL` has at least one `supper_dishes` row and no `non_cooking_kind IS NOT NULL` row has `supper_dishes`, then `ALTER TABLE calendar_events DROP COLUMN IF EXISTS recipe_id`.
- `api/src/RecipeApi/Models/CalendarEvent.cs`, `Data/RecipeDbContext.cs`, `Services/ScheduleService.Dishes.cs` (remove `RecipeId` property, mapping, check-constraint `recipe_id IS NULL` clause, and dual-write), and `Services/ManagementService.Calendar.cs` (keep legacy JSON DTO for old `calendar-events.json` restores).

**Dependencies:** Slices 1–5 complete and green.

**Acceptance boundary:** `task test:database`, `task test:api`, `task typecheck`, `task test:unit`, `task check:contracts`.

- [x] 6.1 Add a database migration test in `test:database` verifying: (a) an un-backfilled `calendar_events` row causes the pre-drop guard to fail cleanly rather than silently lose data, and (b) migrating a populated pre-change schema rewrites `calendar_events_non_cooking_check`, preserves all backfilled dishes, and drops `calendar_events.recipe_id`.
- [x] 6.2 Remove `CalendarEvent.RecipeId`, its dual-write, and `schema.sql`'s `recipe_id` column and index. Build and fix any compiler error. Run `task test:database`, `task test:api`, `task check:contracts`, `task typecheck` and `task test:unit` until all are green with zero contract drift.

## 7. Final Integration, Verification and Commit Checkpoint

- [x] 7.1 Run `task test:smoke -- --isolated` (isolated fresh Docker stack: migration including backfill, constraint rewrite and column drop, health, live endpoint drift) and `task test:e2e`. Reconcile each scenario in `specs/` with its passing test, run `task prepare -- <paths>` if needed, review the complete task-owned diff, and run `task verify` on the reviewed changed-path set. Report actual check statuses and `record_path`.

## Workflow follow-up

- Commit and archive `supper-dishes` (`openspec archive supper-dishes`, then run `task spec:check`). Start `hosting-occasion-voting` only after that commit is clean.

# Proposal

## Why

A supper in WFS is one recipe. Real suppers are often a main with a salad, a side and a dessert, or a brunch spread with two mains. Families who want to plan those today have no good option:

- they keep the extras in their head;
- they use a second date;
- or they add the extra ingredients to the grocery list by hand.

The grocery list, Tonight and cooking only ever know about the one recipe.

Hosting makes this sharper. Guests vote on the main course, and then the hosts build the rest of the menu around the winner. That menu should feed the grocery list like any other plan.

Observed facts that make this a contained change:

- Recipes already carry Sides, Dessert, Appetizer and Beverage meal types (`recipe-editing`).
- Grocery contributors are already keyed by `(occurrenceId, recipeId, ingredientLineId)` (`GroceryDemandEvidence.cs`).
- After `unify-supper-plan-model`, every reader already sees a supper as `plan.kind = meal` with an ordered `dishes` list, and `PlannerSlot` carries `occurrenceId` and `plan`.

## Outcome and Scope

A household can plan several recipes for one date: other mains, sides, desserts, appetizers and drinks.

- **Planner.** Each date keeps showing its headline dish. A quiet line (`with Caesar Salad, Tiramisu` / `avec Salade César, Tiramisu`) expands the date inline into a compact flat list (headline first, then remaining dishes in course order, with no role headings or pills). There, dishes can be removed or shown first (`Show first`). The day's options stay about the whole meal.
- **Role-smart Add vs. Replace on an occupied meal date.** Nobody ever picks a course; a dish's role is derived silently from the recipe's meal types (`Sides`, `Dessert`, `Appetizer`, `Beverage`, otherwise `main`), and the first `main` planned becomes the headline automatically when the current headline is not a `main`.
  - Picking a non-`main` recipe (`side`, `dessert`, `appetizer`, `beverage`) for a meal date—whether from Recipe Detail, `PlanningDayChooser`, or Planner's `Suggestions` / `Search library`—offers **`Add to <Day>'s supper`** (primary) and **`Replace <Day>'s supper`** (secondary).
  - Picking a `main` recipe from Planner's `Suggestions` / `Search library` or Home's `Change plan` goes straight to existing replacement recovery (so single-recipe households see zero new prompts when replacing). Picking a `main` recipe from Recipe Detail or `PlanningDayChooser` offers **`Replace <Day>'s supper`** (primary) and **`Add to <Day>'s supper`** (secondary) so two-main suppers, brunches and untagged sides remain one tap away.
- **Groceries** include every dish, scaled to the date's portions.
- **Cooking.** Every dish can be cooked from Tonight, and each dish records `{ preparedOn, preparedAtUtc }` on its own, so a dessert can be prepared the day before.
  - After a dish is cooked, the cook sees what's left or can leave for now.
  - The supper counts as prepared once every dish is. Dishes nobody marked are recorded as cooked overnight, with the supper.
  - A `Dishes · 3` (`Plats · 3`) control in cooking switches between dishes.
  - Several people can cook different dishes on their own screens at once, and every screen sees what's been cooked without invalidating each other's completion tokens. If a dish was removed on another phone while being cooked, completing it still records the recipe's undated `LastCookedDate`, explains it was removed from `<Day>`'s supper, and offers remaining dishes or `Leave for now`.
- **Moving and clearing.** Moving a supper (swap, drag, Tomorrow including Order-In replacement, Save for Next Week, Sunday carry-forward) moves all of its dishes. `Save for Next Week` on a partly prepared supper reuses `CookedDeferConfirmSheet` (keep vs. reset prepared dishes).

Boundaries:

- **One supper per date.** Dishes belong to the date's supper entry. A second meal on the same date (another meal slot) is out of scope. A brunch or dinner menu is a list of mains and courses on that entry.
- **One portion count per supper**, applied to every dish. Different portions per dish are deferred.
- **Status stays per supper; preparation is per dish.** Each dish records `{ preparedOn, preparedAtUtc }` (no per-dish portion count). The supper's status (Planned, Cooked, Skipped…) stays one value, and it becomes prepared once every dish is. To leave a dish out, remove it.
- **The headline dish is the one voting and automatic planning touch.** Weekly voting, Close Voting suggestions, smart defaults and Discovery only ever place or replace it.
- **No hosting behaviour.** `hosting-occasion-voting` builds on this change after `calendar_events.recipe_id` is retired: the winner becomes the headline, and hosts add the rest.
- **Recipe-free nights stay recipe-free.** Order In, Eating Out, custom and Mystery nights take no dishes. Choosing a recipe for one keeps the existing non-cooking replacement confirmation, and replacing a meal with Order In clears its dishes.

## What Changes

- **Storage.**
  - A new `supper_dishes` table holds every dish of a supper (`occurrence_id`, `recipe_id`, `role`, `position`, `prepared_on`, `prepared_at_utc`), including the headline dish.
  - `calendar_events.recipe_id` is retired in expand/contract steps within this change: add and reconciling backfill, dual write while migrating all readers, then rewrite `calendar_events_non_cooking_check` and drop `recipe_id` in Slice 6 so `hosting-occasion-voting` builds on a single source of truth.
  - Management backup/restore (including a legacy DTO for pre-dish `calendar-events.json` backups), `RecoverySnapshotService` (`Tables`, `DemoClearTables`, `CurrentDemoDispositions`) and Demo reset include `supper_dishes`.
- **Contract.**
  - Two dish operations under `/api/schedule/day/{date}/dishes/{recipeId}`: `PUT` (`{ occurrenceId, headline? }` to add or make headline) and `DELETE` (`?occurrenceId=` to remove). No separate full-array reorder or `Change role` endpoint.
  - `SupperDishDto` gains optional `preparation` (`DishPreparationDto`: `{ preparedOn, preparedAtUtc }`); `dishes` `maxItems` is lifted.
  - `IngredientProjection` and `PrepareSupperResult` expose per-dish preparation (`dishPreparation`, `alreadyPrepared`, and nullable supper `preparation` until all dishes complete).
- **Server.**
  - Grocery derivation, ingredient projection, cooking completion, last-cooked dates and cooldown, deletion guards (using `DeploymentCalendar`), purge (with week grocery recomputation), search/discovery/voting "planned" facts, all movement/swap/overwrite paths and recovery snapshots read `supper_dishes`.
  - Voting, smart defaults and Discovery keep working on the headline.
- **PWA.**
  - Planner: a `with …` / `avec …` dish line that expands the day inline into a flat list to view recipes, `Show first`, or `Remove` (collapsing cleanly when reduced to one dish).
  - Role-smart `Add to <Day>'s supper` / `Replace <Day>'s supper` across Recipe Detail, `PlanningDayChooser`, and non-`main` picks from Planner/Home Search and Suggestions.
  - Tonight lists the other dishes; cooking works from any dish in parallel.
  - EN/FR copy (`souper` / `avec …`), user guide, and stateful mock-API handlers.

## Capabilities

### New Capabilities

- `supper-dishes`: a supper made of an ordered list of dishes with derived course roles and a headline. Covers managing dishes inline in Planner, the role-smart add-or-replace choice for an occupied date, dishes moving with their supper, and keeping voting and automatic planning to the headline.

### Modified Capabilities

- `meal-assignment`: planning a recipe for a date that has a meal uses role-smart Add vs. Replace; replacement recovery starts directly for `main` picks from Planner/Home replacement and when `Replace <Day>'s supper` is chosen elsewhere.
- `grocery-shopping`: grocery needs come from every dish of each recipe-bearing supper.
- `cooking`: completing a dish of a saved supper prepares that dish (`{ preparedOn, preparedAtUtc }`). The supper is prepared once every dish is. Cooking a multi-dish supper offers a `Dishes · <n>` switcher and, after each dish, the dishes still to cook with `Leave for now`. Several screens can cook in parallel without token conflicts, and a dish removed elsewhere falls back to undated recipe completion.
- `planning-lifecycle`: overnight finalization of a past supper also records each dish nobody marked as cooked on the supper date, keeping dishes prepared earlier.
- `recipe-recycle-bin`: a recipe planned as any dish of a supper on or after deployment-local today cannot be moved to the bin.

## Impact

- **Data:** `api/database/schema.sql` and `api/database/compatibility.sql` (`supper_dishes` table, reconciling backfill, `calendar_events_non_cooking_check` update, guarded drop of `calendar_events.recipe_id`); `RecoverySnapshotService` (`Tables`, `DemoClearTables`, `CurrentDemoDispositions`); `ManagementBackupService`, `ManagementRestoreService` and `ManagementService.Calendar`.
- **Contracts:**
  - `specs/openapi/paths/schedule.yaml` (`PUT` and `DELETE` `/api/schedule/day/{date}/dishes/{recipeId}`);
  - `specs/openapi/schemas/schedule.yaml` (`UpsertSupperDishDto`, `DishPreparationDto`, `SupperDishDto`, `dishes` `maxItems` lifted);
  - `specs/openapi/schemas/recipes.yaml` (`IngredientProjection` `dishPreparation`, `PrepareSupperResult` `dishPreparation` + `alreadyPrepared` + nullable `preparation`);
  - the generated client under `pwa/src/lib/api/generated/`.
- **Backend:**
  - All server readers/writers of `CalendarEvent.RecipeId`: `ScheduleService.*` (projection, `CloseRoundInTransactionAsync`, `SwapInternalAsync`, `AssignRecipeAsync`, `FillTheGapAsync`, `ValidateDayAsync`, `.Assignment`, `.Tomorrow`, `.Defer`, `.Removal`, `.Preparation`), `SupperServingsService`, `GroceryRecomputeService`, `SupperProjectionInputs`, `SupperProjectionInvalidation`, `IngredientProjectionService`, `RecipeSearchService`, `RecipeSearchFilterMaterializer`, `DiscoveryService`, `SmartDefaultsReader`, `VotingSession`, `RecipeLifecycleService`, `RecipePurgeService`, `ReconcileRecipeRotationProcessor`, `RecipeStartupMigrator`, `ManagementService.Calendar`, `ManagementBackupService`, `ManagementRestoreService`, `RecoverySnapshotService`.
  - A single `ScheduleService.Dishes.cs` (`SupperDishes`) writer inside `ScheduleService`.
- **Frontend:**
  - `PlannerDayCard.tsx`, `PlannerDayMealBody.tsx`, `PlanningPivotSheet.tsx`, `usePlannerSlotActions.ts`, `usePlannerReplacementActions.ts`, `PlannerOverlays.tsx`, `components/recipes/PlanningDayChooser.tsx`, `useRecipesPlanningTarget.ts`, `useRecipesSlotAssignment.ts`, `recipesDetailPlanningProps.ts`, Home Tonight and `useTonightRecoveryFlow.ts`, `CooksMode.tsx` and `cooks-mode/*`, and `weekStore.ts`.
  - Locale files (`en` / `fr`), `docs/user-guide.md` and `pwa/e2e/mock-api.ts`.
- **Prerequisite:** `unify-supper-plan-model` archived.
- **Downstream:** `hosting-occasion-voting` depends on this change being archived.

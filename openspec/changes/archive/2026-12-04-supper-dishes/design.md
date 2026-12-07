# Design

## Context and Existing Ownership

Motivation and scope are in `proposal.md`. This change builds on `unify-supper-plan-model`. After that change:

- the schedule exposes `plan.kind = meal` with `dishes[]` (exactly one, role `main`);
- the server builds it in `SupperPlan.From(CalendarEvent?)`;
- `PlannerSlot` (`pwa/src/lib/planner/slotAssignment.ts`) carries `plan` and `occurrenceId`;
- the PWA reads the headline dish through `headlineDish(plan)` (returning `dishes[0]` for any dish-bearing plan).

Observed facts in current source:

- **Storage.**
  - `calendar_events` (`api/database/schema.sql`) holds one supper per date (`meal_slot = 0`, `UNIQUE (date, meal_slot)`), plus `CONSTRAINT calendar_events_non_cooking_check` which references `AND status = 3 AND recipe_id IS NULL`.
  - Status, `PreparedOn`, `PreparedAtUtc` and the `SupperPreparation` receipt fields live on `calendar_events`.
- **Readers and writers of `CalendarEvent.RecipeId`.**
  - `ScheduleService.*` (`ScheduleService.cs` projection, `CloseRoundInTransactionAsync`, `SwapInternalAsync`, `AssignRecipeAsync`, `FillTheGapAsync`, `ValidateDayAsync`, `RecalculateLastCookedDateAsync`, `FinalizeOverdueMealsAsync`, plus `.Assignment`, `.Tomorrow`, `.Defer`, `.Removal`, `.Preparation`);
  - groceries, projections and servings: `GroceryRecomputeService`, `SupperProjectionInputs`, `SupperProjectionInvalidation`, `IngredientProjectionService`, `SupperServingsService`;
  - search and planning: `RecipeSearchService`, `RecipeSearchFilterMaterializer`, `DiscoveryService`, `SmartDefaultsReader`, `VotingSession`;
  - recipe lifecycle: `RecipeLifecycleService` (soft-delete guard), `RecipePurgeService`, `ReconcileRecipeRotationProcessor`, `RecipeStartupMigrator`;
  - management and recovery: `ManagementService.Calendar`, `ManagementBackupService`, `ManagementRestoreService`, `RecoverySnapshotService` (`Tables`, `DemoClearTables`, `CurrentDemoDispositions`).
- **Movement and overwrites.**
  - `SwapInternalAsync` (`ScheduleService.cs`) moves `Date` only when `toEvent == null`; when both dates have entries (two meals, or meal + Order In), it **keeps both `CalendarEvent.Id`s on their original dates** and swaps scalar columns (`Status`, `VoteCount`, `NonCookingKind`, `Preparation`).
  - `MoveTomorrowAsync` (`ScheduleService.Tomorrow.cs`) updates `Date` in place for ordinary chains, **except** when `sourceNonCooking != null` or `source.Status == Skipped`, where it inserts a new `CalendarEvent` (`Guid.NewGuid()`) on `destination` and turns `source` into recipe-free `Skipped`.
  - `MoveDeferAsync` (`ScheduleService.Defer.cs`) creates a separate destination `CalendarEvent` when `sourceNonCooking != null` or `source.Status == Skipped`, and moves `source.Date` otherwise.
  - `AssignRecipeAsync` (`requireEmpty == false`) carries an evicted Sunday recipe forward to next Monday, and `ValidateDayAsync` (`replaceRecipe == true`) turns a planned meal into a recipe-free non-cooking row.
- **Locks and publication.**
  - Calendar and portions mutations serialize under `SupperServingsService.BeginAsync` (`LOCK TABLE weekly_plans, calendar_events, supper_servings, family_settings, family_members IN SHARE ROW EXCLUSIVE MODE`), end with `ScheduleRevisionClock.BumpAsync` before commit, and publish via `RefreshCommittedWeekAsync` + `PublishFillTheGapInvalidatedAsync`.

Terms (owned by `supper-dishes`):

- **Dish:** one recipe in a supper, with a derived course role.
- **Role:** `main | side | dessert | appetizer | beverage`, derived automatically from `recipe.MealTypes`.
- **Headline:** the dish at `position = 0`, shown first everywhere.

## Decisions and Tradeoffs

### 1. One source of truth: `supper_dishes` holds every dish

```sql
CREATE TABLE supper_dishes (
  occurrence_id   uuid NOT NULL REFERENCES calendar_events(id) ON DELETE CASCADE,
  recipe_id       uuid NOT NULL REFERENCES recipes(id),
  role            text NOT NULL CHECK (role IN ('main','side','dessert','appetizer','beverage')),
  position        smallint NOT NULL,
  prepared_on     date,
  prepared_at_utc timestamptz,
  PRIMARY KEY (occurrence_id, recipe_id),
  CONSTRAINT supper_dishes_prepared_pair_check CHECK ((prepared_on IS NULL) = (prepared_at_utc IS NULL))
);
CREATE INDEX supper_dishes_recipe_id_idx ON supper_dishes (recipe_id);
```

- **Identity and canonical order.**
  - `(occurrence_id, recipe_id)` enforces "a recipe once per supper" and matches the grocery contributor key `(occurrenceId, recipeId, ingredientLineId)`.
  - `position = 0` marks the headline dish; other dishes have `position >= 1` in insertion order.
  - Every projection orders by: **headline (`position = 0`) first**, then remaining dishes by **course rank (`appetizer = 1, main = 2, side = 3, dessert = 4, beverage = 5`)**, then `(position, recipe_id)`. An appetizer therefore never jumps above the headline, while sides and desserts always follow in natural course order without manual sorting.
- **Expand, reconcile, migrate, drop (`calendar_events.recipe_id`).**
  1. Add `supper_dishes`, run an idempotent reconcile in `compatibility.sql` (ensuring `position = 0` matches `calendar_events.recipe_id` where `recipe_id IS NOT NULL`, and deleting `supper_dishes` where `recipe_id IS NULL` while dual-write is active so a rollback during Slices 1–5 never leaves stale dishes), and dual-write `position = 0` back to `recipe_id`.
  2. Move every reader onto `supper_dishes`.
  3. In Slice 6 (within this change, before `hosting-occasion-voting` starts): rewrite `calendar_events_non_cooking_check` (in `compatibility.sql`, `schema.sql`, and `RecipeDbContext.cs`) to drop `AND recipe_id IS NULL`, assert via `DO $$ … RAISE EXCEPTION` in `compatibility.sql` that no recipe-bearing `calendar_events` row lacks a `supper_dishes` row and no non-cooking row has `supper_dishes`, add a legacy backup DTO for pre-dish `calendar-events.json` restores, and drop `calendar_events.recipe_id` and `CalendarEvent.RecipeId`.

### 2. One writer (`ScheduleService.Dishes.cs`) under the existing lock order

`SupperDishes` (`ScheduleService.Dishes.cs`) is the sole writer of `supper_dishes`, and `supper_dishes` is added immediately after `calendar_events` in `SupperServingsService.BeginAsync`'s `LOCK TABLE` statement so dish edits, swaps, moves, portions and preparation share one deadlock-free lock order.

`SupperDishes` owns:

- **Derived role on insert:** first match in `Sides → side`, `Dessert → dessert`, `Appetizer → appetizer`, `Beverage → beverage`; everything else (`Supper`, `Breakfast`, `Brunch`, `Lunch`, `Snack`, untagged) → `main`.
- **Headline selection:**
  - When adding a dish without `headline: true`: if the current `position = 0` dish is not `main` and the new dish is `main`, the new dish becomes `position = 0`; otherwise the existing headline stays `position = 0` (so planning a Breakfast recipe and then a Supper recipe, or two Supper recipes, keeps the first `main` planned).
  - When `headline: true` (`Show first` in expanded Meal view): promotes that dish to `position = 0` (refused on Hosting days once `hosting-occasion-voting` lands).
  - When removing the headline: promotes the first remaining `main` (by `position`), else the first remaining dish in course order, to `position = 0`.
- **Helper operations for `ScheduleService`:** `SetSingleDishAsync`, `SetHeadlineAsync` (deduplicating if the new headline is already a side on that occurrence), `SwapDishesAsync(fromEvent, toEvent)`, `MoveDishesToNewEntryAsync(source, destination, preservePrepared)`, and `ClearDishesAsync(entry)` (returning any prepared `recipeId`s whose `LastCookedDate` must be recalculated).

### 3. Lightweight per-dish preparation (`{ preparedOn, preparedAtUtc }`) and parallel cooking

- **Storage and DTOs.**
  - `supper_dishes` stores only `prepared_on` and `prepared_at_utc` (`prepared_servings` is omitted—portions are per-supper, frozen on `calendar_events.prepared_servings` when the supper completes).
  - `SupperDishDto` gains optional `preparation: DishPreparationDto | null` (`{ preparedOn, preparedAtUtc }`).
  - `IngredientProjectionService.ReadAsync` validates `(occurrenceId, recipeId)` against `supper_dishes` (instead of `CalendarEvent.RecipeId == recipeId`) and returns `dishPreparation` alongside whole-supper `preparation`.
  - `PrepareSupperResult` carries `dishPreparation` (`DishPreparationDto`), `alreadyPrepared` (`bool`), and nullable supper `preparation` (`SupperPreparation | null`—populated only when this dish was the last unprepared dish, completing the supper).
- **Dish-scoped completion guard.**
  - `PrepareSupperAsync` validates `(expectedOccurrenceId, recipeId, expectedServingVersion)` against the dish's projected quantities and occurrence. It **does not** require whole-meal `PlanToken(entry) == expectedPlanToken`, so three phones completing dishes in parallel—or someone adding Garlic Bread while Lasagna bakes—never invalidate each other's completion tokens.
  - If `dish.PreparedOn != null` already, `PrepareSupperAsync` commits nothing and returns `alreadyPrepared = true` with the stored `dishPreparation` and current supper `preparation`.
  - When the last unprepared dish completes, the same transaction writes `calendar_events` `Status = Cooked` and its full `SupperPreparation` receipt.
- **Dish removed on another phone while open in Cook mode.**
  - When live state or a `409` on `prepareSupper` shows the open `recipeId` is no longer in `occurrenceId` (or the occurrence was removed/replaced), `CooksMode` calls undated `markCooked(recipeId)` so `LastCookedDate` still records that the recipe was cooked, informs the cook `<Dish> was removed from <Day>'s supper`, and shows any remaining unprepared dishes on `<Day>` or `Leave for now` (never entering the `409` `reviewPreparation` loop).
- **Overnight finalization, `LastCookedDate` and cooldown.**
  - `FinalizeOverdueMealsAsync` (`Workflows/dreaming.yaml` `finalize-overdue-meals`, before `reconcile-recipe-rotation` and `materialize-recipe-search-filters`) marks past `Planned`/`Locked` recipe-bearing suppers `Cooked`, sets `prepared_on = event.Date` and `prepared_at_utc` on each unprepared dish (preserving earlier dish preparations), and recalculates `LastCookedDate` for every dish's recipe.
  - `RecalculateLastCookedDateAsync`, `ReconcileRecipeRotationProcessor`, `RecipeSearchFilterMaterializer`, and `CloseRoundInTransactionAsync` read cooked evidence from `supper_dishes` (joined to `calendar_events`).

### 4. Two dish endpoints (no `Change role`, no full-array reorder)

Both endpoints sit under `/api/schedule/day/{date}/dishes/{recipeId}` and return `{ data: ScheduleDayDto }`:

| Operation                                                         | Body / Query                  | Behaviour                                                                                                                                                                  |
| ----------------------------------------------------------------- | ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PUT /api/schedule/day/{date}/dishes/{recipeId}`                  | `{ occurrenceId, headline? }` | Adds the dish (with derived role and auto-headline rule) or, when `headline: true`, makes an existing/added dish `position = 0`. Idempotent no-ops do not bump `revision`. |
| `DELETE /api/schedule/day/{date}/dishes/{recipeId}?occurrenceId=` | `occurrenceId` query param    | Removes the dish and promotes the next headline if needed. Refused with `409` for the last dish of a supper.                                                               |

- **Guards and errors.** `404` for an unknown or soft-deleted recipe; `409` for stale `occurrenceId`, past date, `Cooked` or fully prepared supper, empty/recipe-free date, or removing the last dish.
- **Removal token (`PlanToken`).** Includes the ordered `(recipeId, role, position == 0)` list (excluding dish preparation timestamps so parallel cooks do not churn plan tokens unnecessarily, while guarded whole-supper removal notices dish-set changes).
- **Post-commit follow-up.** Calls existing `RefreshCommittedWeekAsync(monday, context, excludeConnectionId)` + `PublishFillTheGapInvalidatedAsync(weekOffset, monday, excludeConnectionId)`.

### 5. Role-smart Add vs. Replace (discoverable without cluttering single-recipe households)

When a recipe is selected for an editable current/future `meal` date:

- **Non-`main` recipe (`side | dessert | appetizer | beverage`):** Every route—Recipe Detail, `PlanningDayChooser`, Planner `Options → Suggestions / Search`, and Home `Change plan → Search / Suggestions`—opens a compact sheet with **`Add to <Day>'s supper`** (primary) and **`Replace <Day>'s supper`** (secondary).
- **`main` recipe (`Supper`, `Breakfast`, `Brunch`, etc.):**
  - Started from Planner `Options → Suggestions / Search` or Home `Change plan`: goes **straight to existing replacement recovery** (`SkipRecoveryDialog`), keeping 100% zero-extra-step behaviour for single-recipe households.
  - Started from Recipe Detail or `PlanningDayChooser`: opens the sheet with **`Replace <Day>'s supper`** (primary) and **`Add to <Day>'s supper`** (secondary), preventing accidental two-main doubling while keeping two-main suppers, brunches and untagged sides reachable.
- `Replace <Day>'s supper` enters existing replacement recovery for the whole meal (`Tomorrow`, `Save for Next Week`, `Remove`) and then assigns the chosen recipe alone.
- `PlanningDayChooser` displays existing extra dishes (`Lasagna · with Caesar Salad`) and `Add or replace` on editable meal days, and blocks `Add` on past or fully prepared days.

### 6. Moves, swaps, overwrites and partly prepared suppers

- **Swap/drag (`SwapInternalAsync`):** When both dates have `CalendarEvent` rows, `SupperDishes.SwapDishesAsync` swaps their `supper_dishes` sets in the same transaction; when moving onto an empty date, updating `fromEvent.Date` carries `supper_dishes` via FK.
- **Tomorrow (`MoveTomorrowAsync`):** Ordinary chain shifts update `Date` in place; the `sourceNonCooking != null || source.Status == Skipped` branch moves all `supper_dishes` to the newly created destination `CalendarEvent` via `MoveDishesToNewEntryAsync` and clears `source`'s dishes.
- **Defer (`MoveDeferAsync`):** Moves or copies all `supper_dishes`. Whenever `day.plan.dishes.some(d => d.preparation != null)`, Planner (`usePlannerSlotActions.ts`) opens `CookedDeferConfirmSheet` (`preserve` keeps dish preparations; `reset` clears them and recalculates `LastCookedDate` for those recipes).
- **Overwrites and clears (`ValidateDayAsync` `replaceRecipe`, `RemoveRecipeAsync`, `AssignRecipeAsync` including Sunday→Monday):** Clear or carry forward `supper_dishes` via `SupperDishes` and recalculate `LastCookedDate` for any cleared prepared dishes.

### 7. Cook mode and Planner UX details

- **Planner card (`PlannerDayCard.tsx` / `PlannerDayMealBody.tsx`).**
  - When `dishes.length > 1`, a full-width sibling disclosure button (`>= 48 CSS px`, `aria-expanded`) sits below the main row inside `planner-meal`: `with Caesar Salad, Tiramisu` / `avec Salade César, Tiramisu` (1-line clamp).
  - Expanding opens a **flat list** (one date expanded at a time; collapses on week change or when dish count drops to 1, returning focus to `edit-recipe-button`). No role headings or role pills.
  - Headline row shows `Shown first` (`Affiché en premier`) and `Remove`; other rows show `Show first` (`Mettre en premier`) and `Remove` (each `>= 48 × 48 CSS px` with dish-named `aria-label`s). Past/prepared days expand read-only.
- **Cook mode (`CooksMode.tsx` / `cooks-mode/*`).**
  - `Dishes · <n>` (`Plats · <n>`, `>= 48 CSS px`) in `CooksModeHeroHeader` opens a sheet listing the dishes (open dish marked with `aria-current="true"` and visible text; cooked dishes marked `Prepared <Day>`).
  - Step progress reuses `usePlannerStore().cookProgress` (already keyed by `[recipeId, supperDate, context, occurrenceId]`); `gathered` ingredient checks are keyed by `recipeId` in `CooksMode` state; member `cookingViewMode` stays shared.
  - Completing a dish with unprepared siblings remaining opens the what-is-left sheet + `Leave for now` (`Continuer plus tard`); completing the final dish shows the existing celebration.
- **EN/FR copy.** Uses `souper` and `avec …` consistently with `pwa/src/locales/fr/common.json`:
  - `with {{dishes}}` / `avec {{dishes}}`;
  - `{{name}} + 1 dish` / `{{name}} + {{count}} dishes` · `{{name}} + 1 plat` / `{{name}} + {{count}} plats`;
  - `Add to {{day}}'s supper` / `Ajouter au souper de {{day}}`;
  - `Replace {{day}}'s supper` / `Remplacer le souper de {{day}}`;
  - `Clear {{day}}'s meal ({{count}} dishes)` / `Effacer le souper de {{day}} ({{count}} plats)`;
  - `Show first` / `Mettre en premier` · `Shown first` / `Affiché en premier`;
  - `Dishes · {{count}}` / `Plats · {{count}}` · `Leave for now` / `Continuer plus tard`.

## First Observable Slice

Slice 1 delivers an end-to-end vertical tracer bullet across database, API, client, mocks, groceries and Planner UI:

1. `PUT /api/schedule/day/{saturday}/dishes/{caesarSalad}` and `DELETE …/dishes/{caesarSalad}` against PostgreSQL (`supper_dishes` + reconciling backfill + dual-write).
2. `GET /api/schedule` returns ordered dishes (headline first, then course order), week groceries scale all dishes to Saturday's portions, and `week_updated` publishes.
3. Planner shows `with Caesar Salad, Tiramisu`, expands the flat dish list inline, supports `Show first` and `Remove` (collapsing cleanly at 1 dish), and updates `PlanningPivotSheet` multi-dish copy.

## Compatibility, Rollout and Reversal

- **Slices 1–5:** Dual-write `calendar_events.recipe_id` and run the idempotent reconciling backfill in `compatibility.sql` so rolling back during development reconciles cleanly.
- **Slice 6 (final slice in this change):** Rewrites `calendar_events_non_cooking_check`, verifies via SQL check that every recipe-bearing `calendar_events` row has `supper_dishes` and no non-cooking row has `supper_dishes`, adds the legacy JSON DTO to `ManagementService.Calendar` / `ManagementRestoreService` + `supper-dishes.json` to `ManagementBackupService`, registers `supper_dishes` in `RecoverySnapshotService` (`Tables`, `DemoClearTables`, `CurrentDemoDispositions`), and drops `calendar_events.recipe_id` and `CalendarEvent.RecipeId`. After Slice 6 deploys, rollback uses backup/snapshot restore, and `hosting-occasion-voting` starts with zero `CalendarEvent.RecipeId` legacy surface.

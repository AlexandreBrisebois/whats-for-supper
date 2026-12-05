# Design

## Context and Existing Ownership

Motivation and scope are in `proposal.md`. Observed facts:

- **Storage.**
  - `CalendarEvent` (`api/src/RecipeApi/Models/CalendarEvent.cs`) stores `RecipeId?`, `Status` (Planned 0, Locked 1, Cooked 2, Skipped 3, AwaitingConsensus 4), `NonCookingKind` and `NonCookingLabel`.
  - The supper row is `meal_slot = 0`, unique per date.
- **Server inference.**
  - `ScheduleService.GetNonCookingPlan` (`ScheduleService.cs`) returns a non-cooking plan only for `{ Status: Skipped, RecipeId: null }`, defaulting the kind to `order_in`.
  - The day projection (`ScheduleService.cs`, around line 65) builds `ScheduleDayDto(day, date, recipe, status, nonCooking, removalToken, occurrenceId, preparation)`.
  - `IScheduleEventPublisher.PublishSlotUpdatedAsync(date, recipe, status, …, nonCooking, occurrenceId, revision)` repeats the same fields for `slot_updated`.
  - `ScheduleService.Tomorrow.cs`, `.Defer.cs` and `.Removal.cs` test the same conditions inline.
- **PWA inference.**
  - `store/weekStore.ts` keeps `recipe`, `status` and `nonCooking` per day, and forces `nonCooking` to null unless `status === 3`.
  - About 39 files outside `generated/` branch on `day.nonCooking`, `!day.recipe`, `status === 3` or `nonCooking.kind === 'mystery'`.
  - `lib/planner/nonCooking.ts` already holds part of this logic.
- **Contract.**
  - `ScheduleDayDto` and `NonCookingPlanDto` are in `specs/openapi/schemas/schedule.yaml`.
  - `SlotUpdatedEvent` is in `specs/openapi/schemas/sse-stream-events.yaml`.
  - `ScheduleDays` also reaches `GET /api/bootstrap` (`currentWeek`) and the `connected` and `week_updated` events.

Terms:
- **Supper plan:** what a date's supper is: nothing, a meal of one or more dishes, a recipe-free night, or a mystery night.
- **Dish:** one recipe in a meal, with a course role.
- **Headline dish:** the first dish, the one shown when the day is collapsed.

The supper plan is separate from **status**, which is where that plan is in its lifecycle. The `meal-planning` capability owns the projection rule; `non-cooking-plans` owns what a saved recipe-free plan contains.

## Decisions and Tradeoffs

### 1. A discriminated `plan` beside `status`, not a replacement for it

```yaml
SupperPlanDto:
  oneOf: [EmptyPlan, MealPlan, NotCookingPlan, MysteryPlan]
  discriminator: { propertyName: kind }
EmptyPlan:      { kind: empty }
MealPlan:       { kind: meal, dishes: [SupperDishDto] }      # minItems 1; dishes[0] is the headline
SupperDishDto:  { role: main|side|dessert|appetizer|beverage, recipe: ScheduleRecipeDto }
NotCookingPlan: { kind: notCooking, notCooking: { kind: order_in|eating_out|custom, customLabel } }
MysteryPlan:    { kind: mystery }
```

`status` stays, because Locked, Cooked and AwaitingConsensus describe where the whole supper is in its lifecycle, not a different kind of day. Status stays one value per supper; per-dish preparation is added later in `supper-dishes`.

*Alternative:* fold status into the kind (`cooked`, `skipped`, …). Rejected. It would multiply the kinds, and a recipe-backed Skipped entry would have no obvious kind.

### 2. A dish list from the start, with exactly one dish here

`supper-dishes` is approved to follow directly, so the list is a known requirement, not a speculative one (`.agents/core/mission.md`).

- **Shape now, behaviour later.** Shaping `meal` as a list now means the ~39 PWA readers and the server projections are migrated once. Adding `sides` to a single-recipe shape later would leave two places a dish can live, and every reader would have to merge them.
- **Constraints in this change.**
  - `dishes` always has length 1, with role `main`.
  - A dish is identified by its recipe within the supper: one recipe appears at most once per supper. That rule is what `supper-dishes` enforces, and the grocery demand key `(occurrenceId, recipeId, ingredientLineId)` already relies on it.
- **Roles are courses, not recipe meal types.**
  - A recipe's meal types (Breakfast, Brunch, Supper, Sides, Dessert, …) describe the recipe. A dish's role describes its place in this meal.
  - A brunch or dinner menu is therefore just a list of mains and other courses on the day's supper entry. A second meal on the same date (another meal slot) stays out of scope.

*Alternative:* keep one `recipe` and add an optional `sides` list later. Rejected: it gives the main dish a special place forever and splits every reader.

### 3. Derivation rule, stated once on each side

On the server and in the PWA, the plan is derived in this order:

1. A loaded related recipe gives `meal` with one `main` dish, whatever the status.
2. Otherwise, Skipped with stored kind `mystery` gives `mystery`.
3. Otherwise, any other Skipped entry gives `notCooking`, with the kind defaulting to `order_in`.
4. Anything else gives `empty`.

This reproduces today's output exactly. In particular, an entry whose recipe ID points to a recipe that did not load already renders as empty today, and still does.

- **Server:** a static `SupperPlan.From(CalendarEvent?)` next to the DTOs replaces `GetNonCookingPlan`. The projection, `BootstrapService.ShouldLoadActiveGoto`, `PublishSlotUpdatedAsync` and the inline guards call it. `supper-dishes` later changes only this mapper's input (the dish rows), not its callers.
- **PWA:**
  - `weekStore` and `PlannerSlot` (`lib/planner/slotAssignment.ts`, which also carries `occurrenceId`) store the server's `plan` unchanged.
  - Components narrow on `day.plan.kind`.
  - Code that needs "the recipe" (Tonight card, cook mode, recipe day chooser, move confirmations) calls one `headlineDish(plan)` helper in `lib/planner/` that returns `dishes[0] ?? null` for any plan carrying a non-empty `dishes` list (`meal` here, and Chosen `hosting` in `hosting-occasion-voting`).
  - No component derives a kind from `recipe`, `status` and `nonCooking` again, or indexes `dishes[0]` directly.

*Alternative:* derive the kind only in the PWA and leave the contract alone. Rejected. The server's guards would keep their own copy of the rule, and both later changes need the server to know the kind.

### 4. Additive first, then retire the old fields within this change

1. Add `plan` next to `recipe` and `nonCooking`.
2. Move the PWA over.
3. Remove the old response fields.

Request DTOs (`ValidationDto`, `MoveScheduleDto.sourceNonCooking`) keep `NonCookingPlanDto` unchanged. Removal happens in this change, not in a later cleanup, because the PWA is the only consumer and both sides ship together.

### 5. Storage and requests stay unchanged

The kind is computed when the response is built. No column, constraint or backfill is added. Backup, restore and recovery snapshots are therefore unaffected.

## First Observable Slice

Scenario: **Related recipe is available**, plus **Recipe-free skipped entry** and **Live slot update carries the same plan** (`specs/meal-planning/spec.md`). The path:

1. `GET /api/schedule?weekOffset=0` (real PostgreSQL, `task test:api`) returns `plan` for a recipe day (kind `meal`, one `main` dish), an Order In day, a Mystery day and an empty day.
2. Saving a non-cooking plan emits `slot_updated` with the matching `plan`.
3. The contract tests (`SseEventContractTests`, schedule contract checks under `task check:contracts`) validate both shapes against the OpenAPI schemas.
4. The regenerated client compiles.

At this point the old fields are still present, so the PWA is unchanged and keeps working.

## Compatibility, Rollout and Reversal

- **Mixed versions.** Between slices 1 and 3 the response carries both shapes. A PWA from before this change ignores `plan`. A PWA from after it requires `plan`, which an API from slice 1 onwards always sends.
- **Removing the old fields (slice 3).** This is the only breaking step. It ships in the same deployment as the PWA that no longer reads them. Because the household runs a single API and PWA pair, mixed-version clients only exist in a tab left open across the deployment. Such a tab would show its days as empty until it reloads. This is accepted, since the deployment already replaces the PWA bundle.
- **Reversal.** Revert slice 3 to restore the old fields. No data migration is involved.

## Risks and Deferrable Questions

- **A missed reader in the PWA:** a component still reads `day.recipe` or `day.nonCooking` after removal.
  - Mitigation: after the fields are removed, the generated types no longer have them, so `tsc` (via `task typecheck`) fails at every missed reader.
- **Mock drift:** the Playwright mocks keep emitting the old shape.
  - Mitigation: `pwa/e2e/mock-api.ts` builders are updated in slice 2, and `task test:e2e` runs against them.

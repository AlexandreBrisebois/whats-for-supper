# Proposal

## Why

The kind of supper a date holds is not stated anywhere. Every reader works it out from three fields:

- a nullable `recipe`;
- a `status` from 0 to 4;
- a nullable `nonCooking` whose `kind` can be `mystery`.

Observed today:

- `ScheduleDayDto` and the SSE `slot_updated` event (`specs/openapi/schemas/schedule.yaml`, `sse-stream-events.yaml`) carry only these three fields.
- About 39 PWA files repeat checks such as `day.nonCooking`, `status === 3` and `!day.recipe` (for example `lib/planner/nonCooking.ts`, `store/weekStore.ts`, `components/home/command-center/*`, `components/planner/PlanningPivotSheet.tsx`, `components/recipes/PlanningDayChooser.tsx`).
- On the server, `ScheduleService.*`, `SupperServingsService` and the movement guards repeat the same checks against `CalendarEvent`.

Two planned changes build on this shape:

- `supper-dishes` lets one supper hold several dishes (mains, sides, desserts and other courses).
- `hosting-occasion-voting` adds a hosting day.

Doing either on top of implicit inference would add new branches to every one of those checks. Making the kind explicit, with a list of dishes from the start, means every reader is migrated once.

## Outcome and Scope

Every schedule day and every `slot_updated` event carries one `plan` object with a `kind`:

- `empty`
- `meal`, which holds an ordered list of `dishes`. Each dish has a `role` and a `recipe`. The first dish is the headline.
- `notCooking`, which holds the `order_in`, `eating_out` or `custom` plan and its label
- `mystery`

The server and the PWA each work out the kind in exactly one place, and each reader reads the headline dish through one accessor. Households see no difference: every screen, movement, removal, serving and grocery result stays the same.

Boundaries:

- **One dish in this change.** A `meal` always has exactly one dish, with role `main`, taken from the stored recipe. Adding, removing and ordering dishes is `supper-dishes`.
- **Storage is unchanged.** `calendar_events` and its columns stay as they are. The kind and the dish list are built from them when the response is built.
- **Requests are unchanged.** `POST /api/schedule/day/{date}/validate`, assign, move, defer and remove keep their current request bodies. Only the response and event shapes change.
- **`status` stays.** It still carries the supper's lifecycle (Planned, Locked, Cooked, Skipped, AwaitingConsensus) next to `plan`, and it covers the whole supper. A recipe-backed Skipped entry stays kind `meal` with status 3, as today.
- **No hosting behaviour.** `hosting-occasion-voting` adds the `hosting` kind after this change and `supper-dishes`.

## What Changes

- **Schedule contract.**
  - `ScheduleDayDto` and `SlotUpdatedEvent` gain a required `plan` field: a union of the four kinds, with `kind` as the discriminator.
  - `meal` holds `dishes[]` of `{ role, recipe }`.
  - The same shape reaches `GET /api/schedule`, `GET /api/bootstrap` `currentWeek`, and the SSE `connected`, `week_updated` and `slot_updated` events.
- **BREAKING (responses only):**
  - Once the PWA reads `plan`, the top-level `recipe` and `nonCooking` fields are removed from `ScheduleDayDto` and `SlotUpdatedEvent`.
  - The PWA is the only consumer. It is migrated in this change before the fields are removed.
- **Server.** One place derives a day's plan from a `CalendarEvent`. Schedule projections, SSE publication and the existing guards that check for "recipe-free", "non-cooking" or "mystery" use it.
- **PWA.**
  - The week store and `PlannerSlot` keep `plan` (and `occurrenceId`) on each day.
  - The repeated checks across Home, Planner, the recipe day chooser and the live-update hooks read `plan.kind`.
  - Readers that need "the recipe" read the headline dish through one `headlineDish(plan)` helper (returning `dishes[0]` for any dish-bearing plan), so longer dish lists in `supper-dishes` and Chosen `hosting` plans in `hosting-occasion-voting` do not re-migrate them.
  - The Playwright mock API emits `plan`.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `meal-planning`: a schedule day exposes its supper as a `plan` with an explicit kind and, for a cooked supper, an ordered dish list, instead of a nullable recipe and a nullable non-cooking plan.
- `non-cooking-plans`: a saved recipe-free plan is published on `slot_updated` as a `notCooking` or `mystery` plan, instead of a null recipe plus a non-cooking field.

## Impact

- **Contracts:**
  - `specs/openapi/schemas/schedule.yaml`: `SupperPlanDto` and `SupperDishDto` (new), `ScheduleDayDto`.
  - `specs/openapi/schemas/sse-stream-events.yaml`: `SlotUpdatedEvent`.
  - The generated client under `pwa/src/lib/api/generated/`.
- **Backend (`api/src/RecipeApi/`):**
  - `Dto/ScheduleDays.cs` and `Dto/NonCookingPlanDto.cs`.
  - The schedule projection in `Services/ScheduleService.cs` and active Go-To check in `Services/BootstrapService.cs`.
  - `Infrastructure/SseEventPublisher.cs` and `IScheduleEventPublisher.cs`.
  - The kind guards in `ScheduleService.Tomorrow.cs`, `.Defer.cs` and `.Removal.cs`.
  - Contract and integration tests under `api/src/RecipeApi.Tests/`.
- **Frontend (`pwa/src/`):**
  - `store/weekStore.ts`, `hooks/useScheduleStream.ts` and `lib/planner/*` (including `slotAssignment.ts` `PlannerSlot`).
  - Home command-center and Tonight components, Planner sheets and `_components`, `components/recipes/PlanningDayChooser.tsx`.
  - `pwa/e2e/mock-api.ts`.
- **Unchanged:** `api/database/schema.sql`, `compatibility.sql`, backup/restore and recovery snapshots.
- **Downstream:** `supper-dishes`, then `hosting-occasion-voting`, depend on this change being archived.

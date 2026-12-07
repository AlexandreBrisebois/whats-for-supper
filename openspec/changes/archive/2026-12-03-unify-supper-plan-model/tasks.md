# Tasks

## Swarm Execution and Sequence Guide

- **Position in sequence:** Change **1 of 3** (`unify-supper-plan-model` → commit & archive → `supper-dishes` → commit & archive → `hosting-occasion-voting`).
- **Wave structure:** Slices 1 → 2 → 3 are sequential across the contract boundary (`specs/openapi/` and `pwa/src/lib/api/generated/`). Inside Slice 2, once `store/weekStore.ts` and `lib/planner/` (`headlineDish`, `slotAssignment.ts`, `nonCooking.ts`) land, independent UI surfaces (Home/Tonight, Planner `_components` + sheets, Recipes chooser/confirmation, and `pwa/e2e/mock-api.ts`) have disjoint file ownership and may run in parallel worker shares before integrated `task typecheck`, `task test:unit` and `task test:e2e`.
- **Commit boundary:** Run Slice 4 (`task prepare` if needed, then `task verify` on the complete task-owned path set), commit, and archive `unify-supper-plan-model` (`openspec archive unify-supper-plan-model`) before starting `supper-dishes`.

## 1. Server Projects an Explicit Supper Plan (additive)

**Outcome and scenarios:**

- Schedule reads, bootstrap `currentWeek` and SSE `connected` / `week_updated` / `slot_updated` carry `plan` beside the unchanged `recipe` and `nonCooking`.
- `specs/meal-planning/spec.md`: all five scenarios of "Project stored recipe and non-cooking read content".
- `specs/non-cooking-plans/spec.md`: "Publish a saved recipe-free slot before returning success".

**Owners and boundaries:**

- `specs/openapi/schemas/schedule.yaml` (`SupperPlanDto`, `SupperDishDto`, `ScheduleDayDto`) and `specs/openapi/schemas/sse-stream-events.yaml` (`SlotUpdatedEvent`), plus `pwa/src/lib/api/generated/`.
- `api/src/RecipeApi/Dto/ScheduleDays.cs`; the `SupperPlan.From(CalendarEvent?)` mapper (design Decision 3).
- `api/src/RecipeApi/Services/ScheduleService.cs` projection and inline kind guards (`ScheduleService.Tomorrow.cs`, `.Defer.cs`, `.Removal.cs`), `Services/BootstrapService.cs` (`ShouldLoadActiveGoto`), and `Infrastructure/SseEventPublisher.cs` / `IScheduleEventPublisher.cs`.
- No PWA behaviour changes in this slice.

**Dependencies and prerequisites:** none.

**Acceptance boundary:** real PostgreSQL through `task test:api`; client sync through `task gen:client` + `task gen:client:check`; contract validation through `task check:contracts`.

- [x] 1.1 Add failing tests:
  - a PostgreSQL integration test in `NonCookingPostgresTests` (or a sibling) that reads a week with a recipe day, a recipe-backed Skipped day, an Order In day with no stored kind, a Mystery day and an empty day, and asserts each `plan.kind` and its content, including a single `main` dish for both recipe days;
  - an `SseEventContractTests` case asserting `slot_updated` carries `plan`.

  Run `task test:api` and observe them fail because `plan` is missing.

- [x] 1.2 Make the server emit `plan`:
  - add `SupperPlanDto` (discriminated by `kind`) and `SupperDishDto` (role enum `main | side | dessert | appetizer | beverage`) to the OpenAPI schemas, with `dishes` `minItems: 1` and `maxItems: 1` and `plan` `required` on `ScheduleDayDto` and `SlotUpdatedEvent`;
  - add the server DTOs and `SupperPlan.From`;
  - replace `GetNonCookingPlan`, `BootstrapService.ShouldLoadActiveGoto`'s recipe/non-cooking checks, and the inline recipe-free / mystery checks in Tomorrow, Defer and Removal with the mapper;
  - pass `plan` through `PublishSlotUpdatedAsync`.

  Run `task gen:client`, then confirm `task gen:client:check` and `task test:api` are green (including the 1.1 tests and the existing schedule, bootstrap, non-cooking, Tomorrow, Defer and removal suites).

- [x] 1.3 Run `task check:contracts` and confirm the schedule, bootstrap and SSE examples validate with `plan`. Update any OpenAPI examples that list days.

## 2. PWA Reads the Plan Kind

**Outcome and scenarios:**

- Every PWA reader decides what a day holds from `day.plan.kind`, and `PlannerSlot` carries `plan` and `occurrenceId`. Home, Planner, the recipe day chooser and live updates behave exactly as before.
- Behaviour coverage is the existing unit and E2E suites for `meal-planning`, `non-cooking-plans`, `tonight-meal-decisions`, `meal-rescheduling` and `household-live-updates`.

**Owners and boundaries:**

- Foundation wave (sequential first): `pwa/src/store/weekStore.ts` (day shape, `slot_updated` apply, optimistic overlays), `pwa/src/hooks/useScheduleStream.ts`, `pwa/src/lib/planner/*` (`headlineDish`, `slotAssignment.ts` `PlannerSlot` with `plan` + `occurrenceId`, `nonCooking.ts`), and `pwa/src/lib/api/planner.ts`.
- Consumer wave (disjoint files after foundation):
  - Home: `pwa/src/components/home/command-center/*` and Tonight components;
  - Planner: `pwa/src/components/planner/*` sheets and `pwa/src/app/(app)/planner/_components/*`;
  - Recipes: `pwa/src/components/recipes/PlanningDayChooser.tsx`, `NonCookingReplacementConfirmation.tsx`, and `pwa/src/app/(app)/recipes/experience/*` slot readers;
  - Mocks: `pwa/e2e/mock-api.ts` builders.
- Request payloads are unchanged.

**Dependencies and prerequisites:** Slice 1 complete (the generated client has `plan`).

**Acceptance boundary:**

- TypeScript and PWA unit tests (`task typecheck`, `task test:unit`).
- Playwright E2E against the stateful mock API (`task test:e2e`).
- One run against the real API is covered by Slice 3's verification.

- [x] 2.1 Add failing unit tests:
  - `weekStore` keeps `plan` from a schedule read and from `slot_updated`;
  - `getPlannerSlot` and `PlanningDayChooser` populate `plan` and `occurrenceId` on `PlannerSlot`;
  - an optimistic non-cooking save, a Remove supper plan action and a recipe assignment set `plan` to `notCooking`, `empty` and a one-dish `meal` respectively, and `headlineDish(plan)` returns `dishes[0]` for any dish-bearing plan (`meal` here) and `null` otherwise.

  Run `task test:unit` and observe them fail.

- [x] 2.2 Move readers to `plan.kind`:
  - store `plan` in `weekStore` and `PlannerSlot` (alongside `occurrenceId`) and set `plan` in every optimistic overlay;
  - replace each `day.nonCooking`, `!day.recipe`, `status === 3` and `kind === 'mystery'` inference with `plan.kind` narrowing (helpers in `lib/planner/nonCooking.ts` become thin `plan` readers);
  - route every read of "the recipe" through `headlineDish(plan)` in `lib/planner/`;
  - make the mock-API builders emit `plan`.

  Run `task typecheck` and `task test:unit` and expect both to be green.

- [x] 2.3 Run `task test:e2e` and expect it to be green, including `assertCookbookVisualA11y` on Home Tonight and Planner (recipe, Order In, Mystery and empty days) in both `aa` and `aaa` contrast levels, with no screenshot or copy changes. Confirm with `if command -v rg >/dev/null 2>&1; then rg -n "\.nonCooking\b|day\.recipe\b|status === 3" pwa/src --glob '!**/generated/**'; else grep -rn -E "\.nonCooking\b|day\.recipe\b|status === 3" pwa/src --exclude-dir=generated; fi` that the only remaining hits are request payloads, and confirm with a matching search for `dishes\[0\]` that only `headlineDish` indexes the list.

## 3. Retire the Implicit Fields

**Outcome and scenarios:** `ScheduleDayDto` and `SlotUpdatedEvent` no longer carry top-level `recipe` or `nonCooking`. Every Slice 1 and Slice 2 scenario still passes.

**Owners and boundaries:**

- The same contract files, server DTOs, `BootstrapService.cs` and publisher as Slice 1, plus `pwa/src/lib/api/generated/` and `pwa/e2e/mock-api.ts`.
- Request DTOs keep `NonCookingPlanDto`.

**Dependencies and prerequisites:** Slice 2 complete.

**Acceptance boundary:** `task typecheck`, `task test:api`, `task test:unit`, `task check:contracts`, `task test:e2e` and `task test:smoke -- --isolated` (isolated Docker stack with migration, health and endpoint-drift checks).

- [x] 3.1 Remove `recipe` and `nonCooking` from `ScheduleDayDto` and `SlotUpdatedEvent` in the OpenAPI schemas, the server DTOs and the publisher signature. Regenerate the client with `task gen:client`, verify `task gen:client:check`, then run `task typecheck` and `task test:unit` and fix any missed readers reported by `tsc`.
- [x] 3.2 Run `task test:api`, `task check:contracts`, `task test:e2e` and `task test:smoke -- --isolated`, and expect all of them to be green. Confirm with `task spec:check -- unify-supper-plan-model --type change` that the meal-planning and non-cooking-plans deltas match what shipped.

## 4. Final Integration, Verification and Commit Checkpoint

- [x] 4.1 Reconcile each scenario in `specs/` with its passing test. Run `task prepare -- <paths>` if needed, review the complete task-owned diff, then run `task verify` with the reviewed changed-path set. Report the actual statuses and the `record_path`.

## Workflow follow-up

- Commit and archive `unify-supper-plan-model` (`openspec archive unify-supper-plan-model`, then run `task spec:check`). Start `supper-dishes` only after that commit is clean.

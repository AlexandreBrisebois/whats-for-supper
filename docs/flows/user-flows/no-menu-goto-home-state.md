> Current copy: the public non-cooking choice is **Take Out** / **À emporter**; internal `order_in` identifiers remain compatible. Older behavior narratives below are historical context. Saved recipe-free non-Mystery plans now use the full Tonight card and explicit Edit supper plan handoff.

# Flow: No Planned Meal + GOTO Configured → Home State

> ✅ **Updated for unified `AppShellBootstrap` & `weekStore`.**
>
> This document reflects the current implementation:
>
> - Unified `weekStore` ([`pwa/src/store/weekStore.ts`](../../../pwa/src/store/weekStore.ts)) is the single source of truth for both the Planner and Home (`pinnedCurrentWeek` / `selectTodayState` / `useTodayPlan`).
> - `AppShellBootstrap` seeds `weekStore`, `familyStore` (including `activeGoto`), `featureFlagStore`, `captureStore`, and `discoveryStore` in one client request (`GET /api/bootstrap`).
> - The primary action button is labelled **"Make This Tonight"** (prop name `onConfirmGoto` is unchanged).
> - Empty state explains Go-To recipes and links to Search; the legacy Go-To settings card and ochre CTA pill are retired.
> - `router.refresh()` is no longer called from any action handler.
> - Optimistic writes are protected by `pendingMutations` + persisted monotonic `scheduleRevision` (`acceptedRevision`).
>
> Historical context (Phase 13 stale-cache model) is preserved in the [Historical Model](#historical-model--phase-13-stale-cache) section below.

Historical ADR 033 (`033-recipe-readiness-as-recipe-domain-concern.md`, in Git history).

---

## Current Model — Unified `weekStore` as State Owner

Unified `weekStore` (`pwa/src/store/weekStore.ts`) owns all week and today-scoped supper state (`pinnedCurrentWeek` and `schedule`). `HomeCommandCenter` reads today's derived slice via `useTodayPlan()` / `selectTodayState(state)`; it holds no local state for `currentRecipe`, `isCooked`, `isSkipped`, `sessionDone`, or `isLoading`.

### Derived `TodayProjection` shape (`selectTodayState`)

```ts
interface TodayProjection {
  currentRecipe: ScheduleRecipeDto | null;
  occurrenceId: string | null;
  preparation: SupperPreparation | null;
  nonCooking: NonCookingPlanDto | null;
  status: 0 | 2 | 3; // 0 = none/draft, 2 = cooked, 3 = ordered-in / skipped / non-cooking
  skipCookedCelebration: boolean;
  calendar: CalendarContext | null;
  calendarAnchor: CalendarAnchor | null;
  calendarVersion: number;
  calendarError: string | null;
  pendingCalendarAction: PendingCalendarAction;
  isLoading: boolean;
}
```

Derived flags in `HomeCommandCenter`:

```ts
const isCooked = status === 2;
const isSkipped = status === 3;
const sessionDone = status === 2 || status === 3;
```

### Bootstrap & Home sequence

```mermaid
sequenceDiagram
    autonumber

    actor User
    participant Boot as AppShellBootstrap
    participant HCC as HomeCommandCenter
    participant Store as weekStore
    participant Family as familyStore
    participant PivotCard as TonightPivotCard
    participant Backend as Backend API

    rect rgb(220, 235, 255)
        note over Boot,Backend: Single-request client shell bootstrap
        Boot->>Backend: GET /api/bootstrap
        Backend-->>Boot: BootstrapDto (members, activeGoto, currentWeek with revision)
        Boot->>Family: hydrateFromBootstrap(activeGoto, familyMembers, currentMemberId)
        Boot->>Store: hydrateFromBootstrap(currentWeek)
        note over Store: seeds pinnedCurrentWeek, schedule, calendar & acceptedRevision
    end

    rect rgb(220, 255, 220)
        note over HCC,Store: Home subscribes via useTodayPlan() / selectTodayState
        Store->>HCC: TodayProjection (currentRecipe = null, status = 0)
        HCC->>Store: syncToday() on resume / mount reconciliation
        Store->>Backend: GET /api/schedule?weekOffset=0
        Backend-->>Store: ScheduleDays { revision, ... }
        note over Store: drops stale revisions (revision < acceptedRevision)<br/>and defers while pendingMutations is non-empty
    end

    HCC->>PivotCard: render — empty state (currentRecipe = null, status = 0)
    PivotCard->>User: "What's for Supper?" header, empty pivot footer
```

### Pivot card render condition

`TonightPivotCard` is shown when **all** of the following are true:

```
!currentRecipe && !isSkipped && !sessionDone && !isCooked
```

Do not revert this condition. The previous `!currentRecipe || isSkipped || sessionDone` form was incorrect.

### View priority table

`HomeCommandCenter` renders views in priority order. Multiple views can be visible simultaneously (e.g. a cooked badge alongside the voting nudge card).

| Priority | Condition                                                                                            | View shown                               |
| -------- | ---------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| 1        | `isLoading === true`                                                                                 | `SolarLoader` (replaces all below)       |
| 2a       | `isCooked && !cookedDismissed`                                                                       | `CookedSuccessCard` (full card)          |
| 2b       | `isCooked && cookedDismissed`                                                                        | Compact cooked badge (tap → Cook's Mode) |
| 3        | `!currentRecipe && !isSkipped && !sessionDone && !isCooked`                                          | `TonightPivotCard`                       |
| 4        | `currentRecipe && currentRecipe.id && currentRecipe.name && !isSkipped && !isCooked && !sessionDone` | `TonightMenuCard`                        |

Notes:

- `cookedDismissed` is UI-only local state in `HomeCommandCenter`. Dismissing `CookedSuccessCard` collapses it to the compact badge; `weekStore` (`selectTodayState().status`) remains `2`.
- Condition 4 requires both `id` and `name` to be non-null. A recipe with `name = null` (broken import state) falls through to `TonightPivotCard`. This is the Phase 14 D3 guard.
- The compact cooked badge (2b) taps into `CooksMode` so the user can recover from an accidental "Done" tap.

---

## Empty State — No GOTO Configured

When `gotoRecipeId` is null/falsy:

- Header: **"What's for Supper?"**
- Image area: centered `<Utensils>` icon only — no `<a>` tag, no gradient overlay
- Footer: after the initial active read settles, the ordinary empty pivot keeps its short Go-To explanation and the existing Search handoff through the planner context. The separate Browse tile and legacy Go-To management link are retired. Represented checking/pending and saved Mystery retain their own handoffs.

---

## GOTO-Ready State — "Make This Tonight"

When `gotoRecipeStatus === 'ready'`:

- Header: **"Tonight's Menu"**
- Prep-time badge: shown
- Primary button: **"Make This Tonight"** (ochre, dominant)
- Secondary buttons: **"Quick Find"** (ghost, `border border-indigo/30 bg-transparent`) and **"Take Out"** (ghost, `border border-charcoal/20 bg-transparent`)

The prop name `onConfirmGoto` is preserved across all callers — only the UI label changed.

### "Make This Tonight" tap sequence

```mermaid
sequenceDiagram
    autonumber

    actor User
    participant PivotCard as TonightPivotCard
    participant HCC as HomeCommandCenter
    participant Store as weekStore
    participant MenuCard as TonightMenuCard
    participant Backend as Backend API

    User->>PivotCard: taps "Make This Tonight"
    PivotCard->>HCC: onConfirmGoto()
    HCC->>Store: assignTonightRecipe({ id, name, image })
    note over Store: registers pendingMutations entry + updates pinnedCurrentWeek & schedule synchronously
    Store->>HCC: (subscription) selectTodayState().currentRecipe populated
    HCC->>MenuCard: TonightMenuCard renders immediately ✅
    Store->>Backend: POST /api/schedule/assign  ← background, non-blocking
    Backend-->>Store: 200 OK (ScheduleDays with next revision)
    note over Store: settles pendingMutations + advances acceptedRevision
```

No `router.refresh()` is called. The menu card appears immediately via the Zustand subscription.

---

## GOTO Pending State

When `gotoRecipeStatus === 'pending'`:

- "Make This Tonight" button is disabled; spinner shown
- Polling continues every 5 s via `GET /api/recipes/{id}/status` until `status === 'ready'`

| `gotoRecipeStatus`          | `gotoRecipeId` | Button state                             |
| --------------------------- | -------------- | ---------------------------------------- |
| `'ready'`                   | non-null       | ✅ Enabled — "Make This Tonight"         |
| `'pending'`                 | non-null       | ❌ Disabled — spinner shown              |
| `null` (fetch not complete) | non-null       | ❌ Disabled — loading                    |
| any                         | null           | Short Go-To explanation + Search handoff |

---

## Background Sync — Optimistic Write & Revision Protection

`weekStore.syncToday()` reconciles `pinnedCurrentWeek` (and displayed week 0 if active) on Home/resume without shifting Planner's `weekOffset`.

Reconciliation rules:

| State condition                                     | Sync / SSE behaviour                                                                                 |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `isStaleRevision(revision, acceptedRevision)`       | Silently ignore stale snapshot/event                                                                 |
| `hasPendingMutationsForWeek(...)` or `isDragActive` | Defer incoming `applySnapshot` into `deferredWeekSnapshot`; keep optimistic state until HTTP settles |
| Clean & `revision >= acceptedRevision`              | Advance `acceptedRevision` and update `pinnedCurrentWeek` / `schedule` from server                   |

This prevents background syncs or out-of-order SSE frames from clobbering optimistic recipe assignments or confirmed states.

---

## How GOTO is Set — Readiness by Input Path

All capture-originated paths share the same `pending → ready` lifecycle via `RecipeReadyProcessor`.

| How GOTO was set              | Workflow first step  | `recipeId` in setting when?                | Recipe status journey                          |
| ----------------------------- | -------------------- | ------------------------------------------ | ---------------------------------------------- |
| Library pick (QuickFindModal) | none — recipe exists | at save time                               | immediately `ready` (name + images exist)      |
| Describe it                   | `SynthesizeRecipe`   | after `POST /api/recipes/describe` returns | `pending` → `ready` via `RecipeReadyProcessor` |
| Camera / gallery              | `ExtractRecipe`      | after capture upload returns               | `pending` → `ready` via `RecipeReadyProcessor` |

The `family_goto` setting stores `{ description, recipeId }` in all cases. Readiness is always read from `GET /api/recipes/{id}/status`.

---

## E2E Test Coverage

| Scenario                                                          | Test file             | Status                                           |
| ----------------------------------------------------------------- | --------------------- | ------------------------------------------------ |
| No recipe → pivot card shown, "What's for Supper?" header         | `home-goto.spec.ts`   | ✅                                               |
| Empty state → ochre CTA in footer (not buried in image area)      | `home-goto.spec.ts`   | ✅                                               |
| GOTO ready → "Make This Tonight" enabled                          | `home-goto.spec.ts`   | ✅                                               |
| "Make This Tonight" tap → menu card immediately (no network wait) | `home-goto.spec.ts`   | ✅                                               |
| Page reload after "Make This Tonight" → menu card still shown     | `home-goto.spec.ts`   | ✅                                               |
| Quick Find → menu card immediately (optimistic)                   | `home-goto.spec.ts`   | ✅                                               |
| GOTO pending → "Make This Tonight" disabled, spinner shown        | `home-goto.spec.ts`   | ✅                                               |
| "Take Out" with no recipe → backend write, non-cooking state      | `home-recipe.spec.ts` | ✅                                               |
| "Take Out" with recipe → `SkipRecoveryDialog` opens first         | `home-recipe.spec.ts` | ✅                                               |
| Page reload after "Take Out" → saved non-cooking card shown       | `home-recipe.spec.ts` | ✅                                               |
| SSR returns name=null → pivot card shown (not menu card)          | —                     | ❌ Gap — needs unit test with null-name SSR prop |

> **Note:** `home-recovery.spec.ts` was deleted in `952d879` and split into `home-goto.spec.ts` and `home-recipe.spec.ts`. `home-race.spec.ts` covers polling and optimistic scenarios.

### Shell bootstrap boundary

Because `GET /api/bootstrap` and `/api/schedule` run in the browser rather than Next.js Server Components, Playwright `page.route()` intercepts both cleanly in E2E suites. The "no recipe tonight" state is tested by mocking `GET /api/bootstrap` (or `GET /api/schedule` / `connected` SSE) rather than SSR props. See also [mocking-strategy.md](../../../.agents/skills/nextjs-qa/mocking-strategy.md).

---

## Historical Model — Phase 13 Stale Cache

> This section is preserved for archaeological context only. It describes the broken pre-fix behaviour.

The Phase 13 model embedded recipe readiness in the `family_goto` settings value (`status: 'pending' | 'ready'`). This caused a stale-cache race: `HomeCommandCenter` cached the status at mount time and was never notified when `MarkGotoReadyProcessor` wrote `status: 'ready'` to the DB. The user had to hard-refresh to see the correct state.

This was superseded by ADR 033 (readiness from recipe domain) and fully resolved by the `home-command-center-hardening` spec (todayStore + optimistic writes).

The old "Current Model" sequence diagram and stale-cache table have been removed. See git history for the pre-fix version of this file.

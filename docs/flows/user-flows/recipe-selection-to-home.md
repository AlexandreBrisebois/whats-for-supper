# Flow: Recipe Selection → Home Page (Tonight's Supper)

> ✅ **Updated for unified `AppShellBootstrap` & `weekStore`.**
>
> This document reflects the current implementation:
>
> - Unified `weekStore` ([`pwa/src/store/weekStore.ts`](../../../pwa/src/store/weekStore.ts)) owns all schedule and today-scoped supper state (`pinnedCurrentWeek` + `selectTodayState`).
> - Optimistic writes go through `weekStore.assignTonightRecipe()` (on Home) or `weekStore.assignRecipe()` (on Planner), registering a `pendingMutations` guard and updating `pinnedCurrentWeek` and `schedule` synchronously before firing the network call.
> - `router.refresh()` is **not** called from any action handler. Re-hydration happens through `GET /api/bootstrap` (`AppShellBootstrap`), SSE updates, and background `sync()` / `syncToday()` ordered by persisted `scheduleRevision`.
> - The "Race path" (grey card flash) is historical — resolved in `863451d` and superseded by `weekStore` + `scheduleRevision`.
>
> Historical context (pre-fix race condition) is preserved in the [Historical Race Path](#historical-race-path) section below.

Historical ADR 033 (`033-recipe-readiness-as-recipe-domain-concern.md`, in Git history).

---

## Sequence Diagram — Current Implementation

Two selection paths are shown: Quick Find (from pivot card) and "Make This Tonight" (GOTO confirm), plus Planner assignment for today.

```mermaid
sequenceDiagram
    autonumber

    actor User
    participant PivotCard as TonightPivotCard
    participant HCC as HomeCommandCenter
    participant Store as weekStore
    participant QFM as QuickFindModal
    participant Planner as planner/page.tsx
    participant MenuCard as TonightMenuCard
    participant Backend as Backend API

    %% ─── SHELL BOOTSTRAP ──────────────────────────────────────────────────────
    rect rgb(230, 240, 255)
        note over Store,Backend: Client shell bootstrap (AppShellBootstrap)
        Store->>Backend: GET /api/bootstrap
        Backend-->>Store: BootstrapDto (currentWeek with revision)
        Store->>Store: hydrateFromBootstrap(currentWeek)
        note over Store: sets pinnedCurrentWeek, schedule & acceptedRevision
    end

    HCC->>PivotCard: render — no recipe tonight

    %% ─── PATH A: QUICK FIND ───────────────────────────────────────────────────
    rect rgb(230, 255, 230)
        note over User,QFM: Path A — Quick Find from pivot card
        User->>PivotCard: taps "Quick Find"
        PivotCard->>HCC: onDiscover()
        HCC->>QFM: open QuickFindModal
        QFM->>Backend: GET /api/schedule/fill-the-gap
        Backend-->>QFM: RecipeDto[5]
        QFM->>User: show recipe carousel
        User->>QFM: taps "Select" on a recipe
        QFM->>HCC: onSelect(recipe)
        HCC->>Store: assignTonightRecipe({ id, name, image })
        note over Store: pendingMutations guard + optimistic pinnedCurrentWeek update
        Store->>HCC: (subscription) selectTodayState().currentRecipe populated
        HCC->>MenuCard: TonightMenuCard renders immediately ✅
        Store->>Backend: POST /api/schedule/assign  ← background
        Backend-->>Store: 200 OK (ScheduleDays with next revision)
        note over Store: pendingMutations settled + acceptedRevision advanced
    end

    %% ─── PATH B: MAKE THIS TONIGHT (GOTO) ─────────────────────────────────────
    rect rgb(255, 245, 210)
        note over User,PivotCard: Path B — "Make This Tonight" from pivot card
        User->>PivotCard: taps "Make This Tonight"
        PivotCard->>HCC: onConfirmGoto()
        HCC->>Store: assignTonightRecipe({ id: gotoRecipeId, name: gotoDescription, image: gotoImageUrl })
        note over Store: pendingMutations guard + optimistic pinnedCurrentWeek update
        Store->>HCC: (subscription) selectTodayState().currentRecipe populated
        HCC->>MenuCard: TonightMenuCard renders immediately ✅
        Store->>Backend: POST /api/schedule/assign  ← background
        Backend-->>Store: 200 OK (ScheduleDays with next revision)
    end

    %% ─── PATH C: PLANNER ASSIGNMENT FOR TODAY ─────────────────────────────────
    rect rgb(240, 230, 255)
        note over Planner,Store: Path C — recipe assigned from planner for today's slot
        User->>Planner: selects recipe for today in planner
        Planner->>Store: useWeekStore.getState().assignRecipe(dayIndex, { id, name, image })
        note over Store: pendingMutations guard + both schedule & pinnedCurrentWeek updated synchronously
        Store->>HCC: (subscription) selectTodayState().currentRecipe populated — no navigation needed ✅
        Store->>Backend: POST /api/schedule/assign  ← background
        Backend-->>Store: 200 OK (ScheduleDays with next revision)
    end
```

---

## Optimistic Write Summary

| Step                                   | Actor            | State after                                                                                          |
| -------------------------------------- | ---------------- | ---------------------------------------------------------------------------------------------------- |
| User selects recipe                    | User             | —                                                                                                    |
| `assignTonightRecipe` / `assignRecipe` | `weekStore`      | `pinnedCurrentWeek` & `schedule` updated, `pendingMutations` active — Menu Card shown immediately ✅ |
| `POST /api/schedule/assign` fires      | `weekStore` (bg) | Concurrent SSE/sync snapshots defer into `deferredWeekSnapshot`                                      |
| `POST /api/schedule/assign` completes  | `weekStore`      | `pendingMutations` settles, `acceptedRevision` advances, deferred snapshots reconcile cleanly        |
| `sync()` / `syncToday()` runs          | `weekStore` (bg) | Ignores stale revisions (`revision < acceptedRevision`) and defers while mutations are active        |

---

## Background Sync — Optimistic Write & Revision Protection

`weekStore.sync()` / `syncToday()` reconcile local state with the server schedule without blocking the UI:

| Condition                                           | Sync / SSE behaviour                                                                                 |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `isStaleRevision(revision, acceptedRevision)`       | Silently ignore stale snapshot/event                                                                 |
| `hasPendingMutationsForWeek(...)` or `isDragActive` | Defer incoming `applySnapshot` into `deferredWeekSnapshot`; keep optimistic state until HTTP settles |
| Clean & `revision >= acceptedRevision`              | Advance `acceptedRevision` and update `pinnedCurrentWeek` / `schedule` from server                   |

This replaces both the legacy `router.refresh()` + `pendingConfirmRef` pattern and wall-clock `optimisticWriteAt` windows.

---

## E2E Verification

| Scenario                                                           | Test file             |
| ------------------------------------------------------------------ | --------------------- |
| Quick Find → menu card immediately (no network wait)               | `home-goto.spec.ts`   |
| "Make This Tonight" → menu card immediately                        | `home-goto.spec.ts`   |
| Page reload after "Make This Tonight" → menu card still shown      | `home-goto.spec.ts`   |
| Planner assignment for today → home reflects without navigation    | `home-recipe.spec.ts` |
| Page reload after "Take Out" → pivot card not shown                | `home-recipe.spec.ts` |
| Optimistic recipe survives background sync within 20-second window | `home-race.spec.ts`   |

---

## Historical Race Path

> This section is preserved for archaeological context only. It describes the broken pre-fix behaviour.

Before `home-command-center-hardening`, the flow used `router.refresh()` as the re-hydration mechanism:

1. `handleQuickFindSelect` / `onConfirmGoto` called `setCurrentRecipe(recipe)` optimistically.
2. After `assignRecipeToDay` resolved, `router.refresh()` was called.
3. Next.js re-ran SSR, fetched the schedule, and re-hydrated `todaysRecipe` as a prop.
4. A mount `useEffect` called `getSchedule()` concurrently — if this resolved with stale data inside the gap between `assignRecipeToDay` and `router.refresh()`, the grey empty card flashed briefly.

The `pendingConfirmRef` was introduced as a guard to suppress the stale-data flash, but it was fragile and did not cover all race paths.

This entire mechanism is replaced by `todayStore`. `router.refresh()` no longer appears in any action handler. The `pendingConfirmRef` has been removed.

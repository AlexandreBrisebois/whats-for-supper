# Data Flow: Week Lifecycle — SSE-Aware

**Supersedes:** [`docs/flows/user-flows/planner-week-lifecycle.md`](../user-flows/planner-week-lifecycle.md) (pre-SSE version, preserved for historical context)
**Related docs:** [`grocery-sse-sync.md`](./grocery-sse-sync.md), [`planner-drag-sse.md`](./planner-drag-sse.md), [`today-store-seeding.md`](./today-store-seeding.md), [`../client-domain-model.md`](../client-domain-model.md)

---

## Overview

A week plan moves through four server-side states. With SSE, every transition publishes an event that updates all connected clients immediately — no polling, no navigation required.

This document covers:

- The state machine with SSE events at each transition
- Which stores update on each event
- Multi-week correctness (week 0 vs week 1)
- The `connected` event snapshot and its role in store seeding

---

## Week Status State Machine (SSE-Aware)

```mermaid
stateDiagram-v2
    [*] --> Draft : Week starts (no WeeklyPlan row yet)
    Draft --> VotingOpen : POST /api/schedule/voting/open\n→ SSE: week_updated
    VotingOpen --> Locked : POST /api/schedule/lock\n→ SSE: week_updated
    Locked --> Cooked : Days validated as status=2\n→ SSE: slot_updated (per day)

    Draft : 0 — Draft\nRecipes assigned/moved/removed.\nSSE: slot_updated per mutation.\nSSE: fill_the_gap_invalidated on assign/remove.
    VotingOpen : 1 — VotingOpen\nFamily votes in Discovery.\nSSE: vote_updated per vote.\nSSE: smart_defaults_updated on threshold cross.\nSSE: week_updated on open.
    Locked : 2 — Locked\nAll votes purged.\nRecipes fixed.\nSSE: week_updated on lock.
    Cooked : Days marked cooked.\nSSE: slot_updated per day (status=2).
```

---

## SSE Events at Each Transition

### Draft → Slot Assigned

```
POST /api/schedule/assign
  → DB: INSERT CalendarEvent
  → GroceryRecomputeService: recompute grocery state
  → SSE: slot_updated { date, recipe, status: 0 }
  → SSE: fill_the_gap_invalidated { weekOffset }
```

**Stores updated:**

- `weekStore.applySlotUpdate({ date, recipe, status })` — updates the day card
- `discoveryStore.invalidateFillTheGap(weekOffset)` — triggers Discovery page silent refetch

### Draft → Slot Removed

```
DELETE /api/schedule/day/{date}/remove
  → DB: DELETE CalendarEvent
  → SSE: slot_updated { date, recipe: null, status: 0 }
  → SSE: fill_the_gap_invalidated { weekOffset }
```

**Stores updated:** same as assign.

### Draft → Slot Moved

```
POST /api/schedule/move
  → DB: UPDATE CalendarEvent positions
  → SSE: week_updated { schedule: ScheduleDays }
```

Move affects multiple days, so a full snapshot is pushed rather than individual `slot_updated` events.

**Stores updated:**

- `weekStore.applySnapshot(schedule)` — replaces full week state

### Draft → VotingOpen

```
POST /api/schedule/voting/open
  → DB: UPDATE WeeklyPlan SET Status=1
  → SSE: week_updated { schedule: ScheduleDays }
```

**Stores updated:**

- `weekStore.applySnapshot(schedule)` — `status` field updates to `1`; planner header shows "Voting live" badge

### VotingOpen → Vote Cast

```
POST /api/discovery/{id}/vote
  → DB: INSERT RecipeVote
  → SSE: vote_updated { recipeId, voteCount }
  → (if threshold crossed) SSE: smart_defaults_updated { weekOffset, defaults }
```

**Stores updated:**

- `weekStore.applyVoteUpdate({ recipeId, voteCount })` — vote badge on planner day card
- `discoveryStore.applyVoteUpdate({ recipeId, voteCount })` — `hasFamilyInterest` flag + re-rank in discovery stack
- (on threshold) `weekStore.applySmartDefaultsUpdate(defaults)` — pending slots seeded with consensus picks

### VotingOpen → Locked

```
POST /api/schedule/lock
  → DB: UPDATE WeeklyPlan SET Status=2; DELETE RecipeVotes; persist VoteCount to CalendarEvent
  → SSE: week_updated { schedule: ScheduleDays }
```

**Stores updated:**

- `weekStore.applySnapshot(schedule)` — `status` field updates to `2`; planner shows "Menu's In!"

### Any Day → Cooked

```
POST /api/schedule/day/{date}/validate { status: 2 }
  → DB: UPDATE CalendarEvent SET Status=2
  → SSE: slot_updated { date, recipe, status: 2 }
```

**Stores updated:**

- `weekStore.applySlotUpdate({ date, recipe, status: 2, revision })` — updates the displayed week day card and `pinnedCurrentWeek` (`selectTodayState` updates `CookedSuccessCard` on all Home screens when the date matches `calendar.today`)

---

## Full Sequence: Week 0 from Draft to Cooked

```mermaid
sequenceDiagram
    autonumber

    actor Mom
    actor Family as Family Members
    participant Planner as Planner (weekStore.schedule)
    participant Home as Home (weekStore.pinnedCurrentWeek)
    participant Discovery as Discovery (discoveryStore)
    participant API as .NET API
    participant SSE as SSE Stream

    %% ─── BOOTSTRAP & CONNECTED EVENT ────────────────────────────────────────
    rect rgb(220, 235, 255)
        note over Planner,SSE: App load — AppShellBootstrap + SSE connected
        Planner->>API: GET /api/bootstrap
        API-->>Planner: currentWeek { weekOffset=0, revision, ... }
        Planner->>Planner: weekStore.hydrateFromBootstrap(currentWeek)
        SSE-->>Planner: connected { schedule: ScheduleDays (weekOffset=0, revision) }
        Planner->>Planner: weekStore.applySnapshot(schedule) [dropped if revision < acceptedRevision]
        note over Planner,Home: Both schedule and pinnedCurrentWeek seeded cleanly
    end

    %% ─── DRAFT: ASSIGN RECIPES ───────────────────────────────────────────────
    rect rgb(230, 255, 230)
        note over Planner: Status: 0 (Draft)
        Mom->>Planner: Assigns recipe to Monday
        Planner->>API: POST /api/schedule/assign
        API->>SSE: slot_updated { date: Monday, recipe, status: 0, revision }
        API->>SSE: fill_the_gap_invalidated { weekStartDate }
        SSE-->>Planner: weekStore.applySlotUpdate → Monday card & pinnedCurrentWeek update
        SSE-->>Discovery: discoveryStore.invalidateFillTheGap → silent refetch
    end

    %% ─── OPEN VOTING ─────────────────────────────────────────────────────────
    rect rgb(255, 245, 210)
        note over Planner: Mom taps "Ask the Family"
        Mom->>Planner: Taps "Ask the Family"
        Planner->>API: POST /api/schedule/voting/open
        API->>SSE: week_updated { schedule (status: 1, revision) }
        SSE-->>Planner: weekStore.applySnapshot → "Voting live" badge
        SSE-->>Family: All connected clients see status=1
    end

    %% ─── FAMILY VOTES ────────────────────────────────────────────────────────
    rect rgb(240, 240, 255)
        Family->>Discovery: Votes on Recipe X
        Discovery->>API: POST /api/discovery/{id}/vote
        API->>SSE: vote_updated { recipeId, voteCount }
        SSE-->>Planner: weekStore.applyVoteUpdate → vote badge on day card
        SSE-->>Discovery: discoveryStore.applyVoteUpdate → hasFamilyInterest=true, re-rank
        note over API: If voteCount crosses threshold:
        API->>SSE: smart_defaults_updated { weekStartDate, defaults }
        SSE-->>Planner: weekStore.applySmartDefaultsUpdate → pending slots seeded
    end

    %% ─── LOCK ────────────────────────────────────────────────────────────────
    rect rgb(255, 230, 230)
        Mom->>Planner: Taps "Plan next week" (≥4 recipes)
        Planner->>API: POST /api/schedule/lock
        API->>SSE: week_updated { schedule (status: 2, revision) }
        SSE-->>Planner: weekStore.applySnapshot → "Menu's In!" shown
        SSE-->>Family: All clients see locked state
    end

    %% ─── COOKED ──────────────────────────────────────────────────────────────
    rect rgb(220, 255, 220)
        Mom->>Home: Completes Cook's Mode for Monday
        Home->>API: POST /api/schedule/day/{monday}/validate { status: 2 }
        API->>SSE: slot_updated { date: Monday, recipe, status: 2, revision }
        SSE-->>Home: weekStore.applySlotUpdate → CookedSuccessCard (all members)
        SSE-->>Planner: weekStore.applySlotUpdate → Monday shows cooked state
    end
```

---

## `connected` Event — Revision-Ordered Store Seeding

When the SSE connection is established (or re-established after a disconnect), the server sends a `connected` event with the current week 0 snapshot stamped with the server's persisted `revision`.

```
event: connected
data: { "type": "connected", "schedule": { "weekOffset": 0, "revision": 12, "locked": false, "status": 0, "days": [...] }, "demoGeneration": "..." }
```

**Handler in `useScheduleStream`:**

```typescript
source.addEventListener('connected', (e: MessageEvent) => {
  const { schedule, demoGeneration } = JSON.parse(e.data);
  // demoSession generation checks omitted for brevity
  const weekState = useWeekStore.getState();
  const connectedWeek = absoluteMonday(schedule?.weekStartDate);
  const selectedWeek = absoluteMonday(weekState.weekStartDate);
  weekState.applySnapshot(schedule);
  if (connectedWeek && selectedWeek && connectedWeek !== selectedWeek) {
    void weekState.sync();
  }
});
```

**Why `applySnapshot` updates `pinnedCurrentWeek` without clobbering optimistic work:** `applySnapshot` rejects older frames via `isStaleRevision(schedule.revision, acceptedRevision)` and defers updates while `hasPendingMutationsForWeek` or `plannerStore.isDragActive` is true, updating both `pinnedCurrentWeek` (for Home/Today) and `schedule` (when `weekStartDate` matches) cleanly.

**Limitation:** The `connected` snapshot covers `weekOffset=0` only. If the user is viewing week 1 on the planner, `applySnapshot` updates `pinnedCurrentWeek` for week 0 without replacing the displayed week 1 `schedule`, and triggers `weekState.sync()` so week 1 stays fresh on reconnect.

---

## `applySnapshot` — Smart Defaults Preservation (BS-9)

When `applySnapshot` is called (on `bootstrap`, `connected`, or `week_updated`), it validates `schedule.revision`, updates `acceptedRevision` and `pinnedCurrentWeek`, defers during active drags or `pendingMutations`, and preserves pending smart-default slots:

```typescript
const mergedDays = buildScheduleDays(schedule, undefined, get().schedule);
const prev = get().schedule;

const preserved = mergedDays.map((day) => {
  if (day.recipe || day.status === 3) return day;
  const prevDay = prev.find((p) => p.date === day.date);
  if (
    prevDay?._isPending &&
    nextStatus !== 2 &&
    previousRound === (schedule.votingRoundId ?? null)
  ) {
    return {
      ...day,
      recipe: prevDay.recipe,
      _isPending: prevDay._isPending,
      _voteCount: prevDay._voteCount,
      _unanimousVote: prevDay._unanimousVote,
    };
  }
  return day;
});
```

This prevents pending-slot flicker whenever a `week_updated` event arrives while smart defaults are displayed.

---

## `applySlotUpdate` — Revision & Target Week Guards

`applySlotUpdate` first ignores events where `isStaleRevision(revision, acceptedRevision)` is true, advances `acceptedRevision`, updates `pinnedCurrentWeek` when the date belongs to the current week (or matches `calendar.today`), and updates `schedule` only if `date` exists in the currently displayed week:

```typescript
applySlotUpdate({ date, recipe, status, nonCooking, occurrenceId, preparation, revision }) {
  if (isStaleRevision(revision, get().acceptedRevision)) return;
  // Advance acceptedRevision, update pinnedCurrentWeek if inPinnedWeek || isToday,
  // and update displayed schedule if date matches a slot in state.schedule.
}
```

`AppShellBootstrap` mounts at the layout level and seeds `weekStore` immediately via `GET /api/bootstrap`, while `applySlotUpdate` updates `pinnedCurrentWeek` for today even before the Planner page is visited.

---

## Multi-Week Correctness (R14)

The planner lets users navigate between weeks. SSE must work correctly for any week the user is viewing.

| User is viewing | SSE event arrives for | `applySlotUpdate` result                                                   |
| --------------- | --------------------- | -------------------------------------------------------------------------- |
| Week 0          | Week 0 date           | ✅ Applied — `schedule` and `pinnedCurrentWeek` update                     |
| Week 0          | Week 1 date           | ✅ Ignored on `schedule` (and does not alter `pinnedCurrentWeek`)          |
| Week 1          | Week 1 date           | ✅ Applied to `schedule` (`init(1)` loaded week 1 dates)                   |
| Week 1          | Week 0 date           | ✅ Ignored on displayed `schedule`; `pinnedCurrentWeek` (Today) stays live |

**No special handling needed in `useScheduleStream`.** All `slot_updated` events are passed to `weekStore.applySlotUpdate` unconditionally.

**`week_updated` events** always carry a full snapshot. `applySnapshot` updates `pinnedCurrentWeek` if the snapshot matches `calendar.currentWeekStartDate` and only replaces `schedule` when `monday === get().weekStartDate`. If the user is viewing week 1 when a week 0 `week_updated` arrives, week 1 stays visible on the Planner while `pinnedCurrentWeek` updates in the background for Home.

> **Documented gap:** `week_updated` events are currently scoped to `weekOffset=0`. A lock or voting-open on week 1 does not push a `week_updated` for week 1. The planner's `init(1)` / `sync()` REST fetch is the source of truth for week 1 status changes. This is acceptable for the current single-family use case and is documented here as the intended behaviour.

---

## Store Update Summary

| SSE event                  | `weekStore` (Planner + Tonight)                 | `discoveryStore`                                    | Other stores                                                           |
| -------------------------- | ----------------------------------------------- | --------------------------------------------------- | ---------------------------------------------------------------------- |
| `connected`                | `applySnapshot` (+ `sync()` if `offset !== 0`)  | `setConnected(true)`                                | `demoSession.observe`                                                  |
| `slot_updated`             | `applySlotUpdate` (both `schedule` & pinned)    | —                                                   | `searchPromotionStore.invalidate()`                                    |
| `week_updated`             | `applySnapshot`                                 | —                                                   | `searchPromotionStore.invalidate()`, `ingredientProjectionUpdate`      |
| `vote_updated`             | `applyVoteUpdate`                               | `applyVoteUpdate`                                   | —                                                                      |
| `voting_session_updated`   | —                                               | `applySession`                                      | —                                                                      |
| `smart_defaults_updated`   | `applySmartDefaultsUpdate` (when no session)    | `refreshSession`                                    | —                                                                      |
| `fill_the_gap_invalidated` | —                                               | `invalidateFillTheGap` / `invalidateAllSuggestions` | `searchPromotionStore.invalidate()`                                    |
| `grocery_updated`          | `applyGrocerySnapshot`                          | —                                                   | `refreshGroceries()`                                                   |
| `grocery_extras_updated`   | `applyGroceryExtrasUpdate` / `refreshGroceries` | —                                                   | —                                                                      |
| `capture_step_updated`     | —                                               | —                                                   | `captureStore.hydrate({ silent: true })` (coalesced)                   |
| `recipe_ready`             | —                                               | `markPendingDiscoveryMembers`                       | `gotoStore.markReady`, `captureStore.hydrate({ silent: true })`        |
| `recipe_failed`            | —                                               | —                                                   | `captureStore.removePending`, `captureStore.hydrate({ silent: true })` |
| `recipe_searchable`        | —                                               | —                                                   | `captureStore.hydrate({ silent: true })`, refreshes library search     |
| `recipe_enriched`          | —                                               | —                                                   | `captureStore.hydrate({ silent: true })`                               |
| `recipe_enrichment_failed` | —                                               | —                                                   | `captureStore.hydrate({ silent: true })`                               |
| `demo_reset`               | `resetRevisionBaseline`                         | resets / reloads                                    | resets volatile client state to new `X-Demo-Generation`                |

---

## E2E Test Coverage

| Scenario                                                                 | Test file                        |
| ------------------------------------------------------------------------ | -------------------------------- |
| SSE `slot_updated` → planner day card updates without poll               | `planner-full-cycle.spec.ts`     |
| SSE `week_updated` → planner status transitions to "Voting live"         | `planner-full-cycle.spec.ts`     |
| SSE `week_updated` → grocery checkboxes do not flash (jitter regression) | `grocery.spec.ts`                |
| SSE `vote_updated` → vote badge appears on planner day card              | `planner-full-cycle.spec.ts`     |
| SSE `connected` on reconnect → smart-default pending slots preserved     | unit test in `weekStore.test.ts` |
| `applySlotUpdate` is no-op when schedule is `[]`                         | unit test in `weekStore.test.ts` |

# Client Domain Model — Unified Schedule & Bootstrap Architecture

The unified `weekStore` ([`pwa/src/store/weekStore.ts`](../../pwa/src/store/weekStore.ts)) is the single client source of truth for household meal planning and today's supper state across `HomeCommandCenter` and the Planner page. It is hydrated on shell mount by `AppShellBootstrap` (`GET /api/bootstrap`), accepts optimistic mutations with zero UI lag, and orders server reads and Server-Sent Events using the persisted monotonic `scheduleRevision` (`schedule_revision_state`).

This is not a service worker or offline cache. It is a Zustand store backed by cookie-only identity (`h_access`, `x-family-member-id`), optimistic mutation tracking (`pendingMutations`), and monotonic revision reconciliation (`acceptedRevision`).

---

## Architecture Overview

```mermaid
graph TB
    subgraph SERVER["Server Domain"]
        BOOTSTRAP_API["GET /api/bootstrap<br/>(BootstrapController)"]
        SCHEDULE_API["Schedule API<br/>GET /api/schedule<br/>POST /api/schedule/assign<br/>POST /api/schedule/day/{date}/validate"]
        SSE["SSE /api/stream<br/>(connected, week_updated, slot_updated)"]
        DB[("PostgreSQL<br/>weekly_plans, calendar_events,<br/>schedule_revision_state")]
    end

    subgraph CLIENT["Client Domain — Shell Bootstrap & Unified weekStore"]
        BOOT["AppShellBootstrap<br/>(runs GET /api/bootstrap on mount)"]
        WEEK["weekStore (Zustand)<br/>─────────────────<br/>schedule: UILocalScheduleDay[]<br/>pinnedCurrentWeek: PinnedCurrentWeek | null<br/>acceptedRevision: number<br/>pendingMutations: Record<string, PendingScheduleMutation><br/>deferredWeekSnapshot: ScheduleDays | null<br/>calendar: CalendarContext | null<br/>─────────────────<br/>hydrateFromBootstrap(week)<br/>selectTodayState(state) → TodayProjection<br/>assignTonightRecipe(recipe) / assignRecipe(...)<br/>markCooked(recipeId) / markOrderedIn()<br/>saveRecoveryRecipe(...) / confirmPreparation(...)<br/>applySnapshot(schedule) / applySlotUpdate(update)<br/>sync() / syncToday()"]

        FAMILY["familyStore / featureFlagStore / captureStore / discoveryStore"]
        HCC["HomeCommandCenter<br/>(selectTodayState)"]
        PLANNER["Planner Page<br/>(displayed weekOffset)"]
        PIVOT["TonightPivotCard"]
        MENU["TonightMenuCard"]
    end

    BOOT -->|"GET /api/bootstrap"| BOOTSTRAP_API
    BOOT -->|"hydrateFromBootstrap(currentWeek)"| WEEK
    BOOT -->|"hydrate members, flags, activity, session"| FAMILY

    WEEK -->|"selectTodayState"| HCC
    HCC --> PIVOT
    HCC --> MENU
    WEEK <-->|"read & write displayed week"| PLANNER

    WEEK -.->|"POST /assign, /validate, /move"| SCHEDULE_API
    WEEK -.->|"GET /schedule (sync / syncToday)"| SCHEDULE_API
    SSE -->|"applySnapshot / applySlotUpdate"| WEEK

    BOOTSTRAP_API --- DB
    SCHEDULE_API --- DB
    SSE --- DB

    style WEEK fill:#E1AD01,color:#000,stroke:#c49a00
    style SERVER fill:#f0f4ff,stroke:#c0c8e0
    style CLIENT fill:#f0fff4,stroke:#a0d0b0
```

---

## Key Concepts

### 1. Single-Request Shell Bootstrap (`AppShellBootstrap`)

`AppShellBootstrap` ([`pwa/src/components/AppShellBootstrap.tsx`](../../pwa/src/components/AppShellBootstrap.tsx)) mounts at the authenticated shell level and runs `GET /api/bootstrap` once on startup:

- Hydrates `familyStore` (`currentMemberId`, `familyMembers`, `activeGoto`, `activeGotoChecked`)
- Hydrates `featureFlagStore`, `captureStore` (`activityItems`), and `discoveryStore` (`votingSession`)
- Calls `weekStore.hydrateFromBootstrap(currentWeek, started, received)`, seeding both `schedule` (when `weekOffset === 0`) and `pinnedCurrentWeek` along with `acceptedRevision`

Member identity is strictly cookie-backed (`x-family-member-id` and `h_access`); `family-storage` `localStorage` is not used.

### 2. `pinnedCurrentWeek` vs Displayed `schedule`

- **`schedule`** holds the currently viewed Planner week (`weekOffset` 0, 1, etc.).
- **`pinnedCurrentWeek`** always tracks the real current week (`calendar.currentWeekStartDate`).
- **`selectTodayState(state)`** derives `TodayProjection` (`currentRecipe`, `occurrenceId`, `preparation`, `nonCooking`, `status`, `skipCookedCelebration`, `calendar`, `pendingCalendarAction`, `isLoading`) from `pinnedCurrentWeek` (or `schedule` if it matches today). Home stays accurate even while the Planner is browsing week `+1`.

---

## Optimistic Write & Revision Flow

```mermaid
sequenceDiagram
    actor User
    participant HCC as HomeCommandCenter
    participant Store as weekStore
    participant API as Schedule API

    User->>HCC: Taps "Make This Tonight"
    HCC->>Store: assignTonightRecipe(recipe)

    Note over Store: ① beginMutation('today_assign', weekStartDate)<br/>② Optimistically update schedule & pinnedCurrentWeek

    Store-->>HCC: selectTodayState() updates ✅
    HCC-->>User: TonightMenuCard renders instantly (0ms lag)

    Store->>API: POST /api/schedule/assign (background)
    API-->>Store: 200 OK (ScheduleDays with next scheduleRevision)

    Note over Store: ③ pendingMutations entry settled<br/>④ acceptedRevision advanced via nextRevision()<br/>⑤ Deferred remote snapshot reconciled if needed

    Note over HCC: No router.refresh() — UI already correct
```

---

## Background Sync & Monotonic Revision Ordering

```mermaid
sequenceDiagram
    participant Stream as useScheduleStream / Sync
    participant Store as weekStore
    participant API as Schedule API

    Note over Store: sync() / syncToday() called on resume<br/>(pageshow / visibilitychange) or week mismatch

    Stream->>API: GET /api/schedule?weekOffset=...
    API-->>Store: ScheduleDays { revision, days[], ... }

    alt isStaleRevision(revision, acceptedRevision)
        Note over Store: revision < acceptedRevision<br/>→ Drop stale read/SSE event
    else hasPendingMutationsForWeek(...) or isDragActive
        Note over Store: In-flight mutation or drag active<br/>→ Defer snapshot into deferredWeekSnapshot<br/>→ Protect optimistic state until settled
    else fresh & unblocked
        Note over Store: Advance acceptedRevision<br/>→ Update pinnedCurrentWeek / schedule from server
    end
```

When a `demo_reset` SSE event (or a new `demoGeneration`) arrives, `useScheduleStream` calls `weekStore.resetRevisionBaseline(generation)` so revisions from the new demo generation are accepted cleanly.

---

## Client vs Server Domain Boundary

| Concern                   | Owner                                               | Notes                                                                                  |
| ------------------------- | --------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Shell initial hydration   | `AppShellBootstrap` (`GET /api/bootstrap`)          | Single client request on shell mount; populates member, flags, activity, session, week |
| Displayed week schedule   | `weekStore.schedule` (Zustand)                      | Optimistic writes (`pendingMutations`), drag freeze, and revision-ordered SSE sync     |
| Today's recipe & status   | `weekStore.pinnedCurrentWeek` (`selectTodayState`)  | Shared between Home and Planner; stays pinned to today regardless of `weekOffset`      |
| Schedule version ordering | Server `ScheduleRevisionClock` + `acceptedRevision` | Monotonic persisted revision (`schedule_revision_state`) stamps API & SSE payloads     |
| GOTO recipe readiness     | `gotoStore` + `captureStore` + SSE                  | Hydrated in bootstrap/stream; `captureStore.hydrate({ silent: true })` coalesces SSE   |
| Family identity & prefs   | `familyStore` + HTTP cookies                        | Cookie-backed (`x-family-member-id`, `h_access`), hydrated from `/api/bootstrap`       |
| Voting / lock UI & drags  | `plannerStore` + `discoveryStore` (Zustand)         | Drag state (`isDragActive`) coordinates with `weekStore.deferredWeekSnapshot`          |

# Data Flow: App Shell Bootstrap & Schedule Seeding

> **Supersedes:** Earlier `todayStore` SSR/SSE race notes. The legacy SSR schedule fetch and separate layout initializers have been replaced by `AppShellBootstrap` (`GET /api/bootstrap`), unified `weekStore`, and server-persisted monotonic `scheduleRevision`.

**Related docs:** [`week-lifecycle.md`](./week-lifecycle.md), [`../client-domain-model.md`](../client-domain-model.md), [`../../pwa/src/components/AppShellBootstrap.tsx`](../../pwa/src/components/AppShellBootstrap.tsx), [`../../pwa/src/store/weekStore.ts`](../../pwa/src/store/weekStore.ts), [`../../pwa/src/hooks/useScheduleStream.ts`](../../pwa/src/hooks/useScheduleStream.ts)

---

## Architecture

Instead of split Next.js Server Component fetches racing against client store initializers and SSE `connected` events, the authenticated PWA shell loads household state in a single client request:

1. **Shell mount (`AppShellBootstrap`)**: Calls `GET /api/bootstrap` once inside `useLayoutEffect`.
2. **Store hydration**:
   - `familyStore.hydrateFromBootstrap(...)` sets `familyMembers`, `currentMemberId`, `activeGoto`, and `activeGotoChecked`.
   - `featureFlagStore.hydrate(...)`, `discoveryStore.applySession(...)`, and `captureStore.applyActivityItems(...)` seed flags, active voting session, and Home capture activity.
   - `weekStore.hydrateFromBootstrap(currentWeek, started, received)` anchors the deployment calendar (`CalendarContext`) and calls `applySnapshot(currentWeek)` to seed both `schedule` (when `weekOffset === 0`) and `pinnedCurrentWeek`.
3. **Live SSE updates (`useScheduleStream`)**:
   - `connected`, `week_updated`, and `slot_updated` carry a server-persisted monotonic `revision` (`ScheduleRevisionClock` backed by `schedule_revision_state` in PostgreSQL).
   - `weekStore` compares each incoming revision against `acceptedRevision` via `isStaleRevision(revision, acceptedRevision)`: out-of-order or older frames are ignored regardless of whether bootstrap or SSE arrives first.
4. **Optimistic protection & resume sync**:
   - In-flight optimistic writes are tracked in `pendingMutations` (`hasPendingMutationsForWeek`) so concurrent SSE/bootstrap snapshots defer into `deferredWeekSnapshot` instead of overwriting optimistic UI state.
   - Browser resume (`pageshow` from bfcache or `visibilitychange === 'visible'`) calls `weekStore.sync()` (and `syncToday()` when browsing non-zero weeks), `discoveryStore.refreshSession()`, and `captureStore.hydrate({ silent: true })`.
   - `demo_reset` calls `weekStore.resetRevisionBaseline(generation)` before applying events from the new demo generation.

---

## Ordering Matrix (Bootstrap vs SSE)

| Arrival order                                       | Mechanism                                                                                                                                            | Outcome                                    |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| `GET /api/bootstrap` arrives before SSE `connected` | `hydrateFromBootstrap` sets `acceptedRevision = R`; equal/older SSE `connected` is harmless/ignored, newer `R+1` updates cleanly                     | Consistent state, no double render flicker |
| SSE `connected` arrives before `GET /api/bootstrap` | `connected` sets `acceptedRevision = R`; stale bootstrap (`rev < R`) still anchors calendar context and drops stale week state via `isStaleRevision` | Newer SSE state is preserved               |
| Optimistic mutation in flight when snapshot arrives | `hasPendingMutationsForWeek` or `plannerStore.isDragActive` defers incoming snapshot into `deferredWeekSnapshot`                                     | Zero optimistic revert/jank                |

---

## Clock Pinning & Playwright E2E Pattern

Because `/api/bootstrap` and `/api/stream` are browser-originated requests, Playwright `page.route()` intercepts both cleanly via `pwa/e2e/mock-api.ts` (unlike legacy Server Component fetches).

Tests pin `page.clock.setFixedTime('2026-05-04T12:00:00Z')` and provide the deployment calendar (`calendar.today` from `CalendarContext`), which `weekStore` uses as its authoritative civil date.

**Never use `new Date()` in test files.** Use `currentMonday()` / `toDateStr()` from `mock-api.ts`, which derive from the pinned date.

When providing custom week schedules in `pwa/e2e` tests, ensure mocked `GET /api/bootstrap` (or `GET /api/schedule` / `connected` SSE payloads) carry the expected `revision` and `calendar` metadata so `isStaleRevision` accepts updates in the intended order.

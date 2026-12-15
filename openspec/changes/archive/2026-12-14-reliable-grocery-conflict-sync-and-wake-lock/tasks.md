# Tasks

## 1. Phase 0 — Shared Conflict Classifier, Wake Lock Seam, and Locale Keys

**Outcome and scenarios:** Pure conflict classification, promoted Wake Lock hook, EN/FR `grocery.quantityUpdatedRetry` keys, and `UseGroceryRowSyncOptions.isEmbedded` compile cleanly before parallel Phase 1 slices.
**Owners and boundaries:** `pwa/src/lib/grocery/conflictReconciliation.ts`, `pwa/src/hooks/useScreenWakeLock.ts`, `pwa/src/locales/{en,fr}/grocery.json`, `pwa/src/components/planner/grocery-list/useGroceryRowSync.ts` (options interface only).
**Dependencies and prerequisites:** Approved OpenSpec proposal, delta specs, and design.
**Acceptance boundary:** Static OpenSpec validation and PWA TypeScript compilation.

- [x] 1.1 Create OpenSpec change artifacts (`proposal.md`, `specs/grocery-shopping/spec.md`, `specs/household-live-updates/spec.md`, `design.md`, `tasks.md`) and verify with `task spec:check -- reliable-grocery-conflict-sync-and-wake-lock --type change`.
- [x] 1.2 Create `pwa/src/lib/grocery/conflictReconciliation.ts`, `pwa/src/hooks/useScreenWakeLock.ts`, add `quantityUpdatedRetry` in `pwa/src/locales/{en,fr}/grocery.json`, add `isEmbedded?: boolean` to `UseGroceryRowSyncOptions`, and verify `npm --prefix pwa run typecheck`.

## 2. Phase 1 Worker 1 (`conflict`) — Recipe & Extra Conflict Reconciliation + Quiet Fallback Refresh

**Outcome and scenarios:** Implements `Recover a rejected individual check locally`, `Check an extra by stable identity`, and quiet fallback polling in `Replace received grocery checks only for the loaded week`.
**Owners and boundaries:** `useGroceryRowSync.ts`, `GroceryRecipeRow.tsx`, `useGroceryExtras.ts`, `GroceryExtraRow.tsx`, `GroceryAisleSection.tsx`, and their Vitest suites.
**Dependencies and prerequisites:** Phase 0 shared contracts.
**Acceptance boundary:** Pure unit tests for `conflictReconciliation.ts` plus hook/component Vitest suites with mocked API/store boundaries.

- [x] 2.1 Add `pwa/src/lib/grocery/conflictReconciliation.test.ts` and update `useGroceryRowSync.test.ts`, `useGroceryExtras.test.ts`, `GroceryList.sections-and-ordering.test.tsx`, and `GroceryList.extras.test.tsx` to cover convergent `409`, `retry_drift`, `demand_changed`, `absent`, auto-clearing on remote resolution, unified extra check-error copy, and quiet fallback polling.
- [x] 2.2 Implement intent-aware `409` reconciliation, single bounded retry, auto-clearing error maps, typed error kinds (`save_error` | `quantity_updated`, `check` | `mutation`), and quiet fallback refresh in `useGroceryRowSync.ts`, `GroceryRecipeRow.tsx`, `useGroceryExtras.ts`, `GroceryExtraRow.tsx`, and `GroceryAisleSection.tsx`; pass `npm --prefix pwa exec vitest run src/lib/grocery/conflictReconciliation.test.ts src/components/planner/grocery-list/useGroceryRowSync.test.ts src/components/planner/grocery-list/useGroceryExtras.test.ts src/components/planner/GroceryList.sections-and-ordering.test.tsx src/components/planner/GroceryList.extras.test.tsx`.

## 3. Phase 1 Worker 2 (`stream`) — Self-Healing SSE & Non-Cancelling `refreshGroceries()`

**Outcome and scenarios:** Implements `Keep browser connection failures bounded to the mounted effect` and `Replace received grocery checks only for the loaded week` stream/store behavior.
**Owners and boundaries:** `pwa/src/hooks/useScheduleStream.ts`, `pwa/src/hooks/stream/scheduleStreamHandlers.ts`, `pwa/src/store/week/groceryActions.ts`, and their Vitest suites.
**Dependencies and prerequisites:** Phase 0 shared contracts.
**Acceptance boundary:** Vitest suites using `MockEventSource` and real Zustand `useWeekStore`/`usePlannerStore` state.

- [x] 3.1 Update `useScheduleStream.test.ts`, `useScheduleStream.grocery.test.ts`, `weekStore.grocery.test.ts`, and `groceryRows.test.ts` for `EventSource.CLOSED` jittered backoff, `online`/`visibilitychange`/`pageshow` closed-stream recovery, same-version `grocery_updated` echo skipping `refreshGroceries()`, and non-cancelling `refreshGroceries()` during active local taps.
- [x] 3.2 Implement `CLOSED` reconnect + resume recovery in `useScheduleStream.ts`, same-version echo deduplication in `scheduleStreamHandlers.ts`, and non-cancelling `refreshGroceries()` + echo-skipping `applyGrocerySnapshot` in `groceryActions.ts`; pass `npm --prefix pwa exec vitest run src/hooks/useScheduleStream.test.ts src/hooks/useScheduleStream.grocery.test.ts src/store/weekStore.grocery.test.ts src/store/groceryRows.test.ts`.

## 4. Phase 1 Worker 3 (`wakelock`) — Mobile Fullscreen Screen Wake Lock

**Outcome and scenarios:** Implements `Keep the mobile screen awake during fullscreen grocery shopping` and completes the `useScreenWakeLock` migration from Cook's Mode.
**Owners and boundaries:** `pwa/src/hooks/useScreenWakeLock.ts`, `pwa/src/hooks/useScreenWakeLock.test.ts`, `pwa/src/components/planner/CooksMode.tsx`, `pwa/src/components/planner/cooks-mode/useScreenWakeLock.ts` (delete), `pwa/src/components/planner/GroceryList.tsx`, `GroceryList.test.tsx`, `CooksMode.test.tsx`.
**Dependencies and prerequisites:** Phase 0 `pwa/src/hooks/useScreenWakeLock.ts` and `UseGroceryRowSyncOptions.isEmbedded`.
**Acceptance boundary:** Vitest suites with mocked `navigator.wakeLock`.

- [x] 4.1 Add `pwa/src/hooks/useScreenWakeLock.test.ts` and update `pwa/src/components/planner/GroceryList.test.tsx` covering fullscreen acquisition, `visibilitychange` re-acquisition, unmount release, unmount-before-resolve race, silent unsupported/rejected degradation, and `isEmbedded` skip.
- [x] 4.2 Update `CooksMode.tsx` and `GroceryList.tsx` to use `@/hooks/useScreenWakeLock`, pass `isEmbedded` to `useGroceryRowSync`, remove `pwa/src/components/planner/cooks-mode/useScreenWakeLock.ts`, and pass `npm --prefix pwa exec vitest run src/hooks/useScreenWakeLock.test.ts src/components/planner/GroceryList.test.tsx src/components/planner/CooksMode.test.tsx`.

## 5. Phase 2 — Integration E2E, Full Verification & Independent Review

- [x] 5.1 Reconcile Phase 1 diffs and add Playwright E2E scenarios in `pwa/e2e/grocery.spec.ts` for convergent `409` (recipe row + extra), check-only version-drift `409` single silent retry, quantity-changed `409` (`Updated · Tap to check`), and genuine 500/network failure revert + non-inverted retry; pass `task test:e2e -- e2e/grocery.spec.ts`.
- [x] 5.2 Run `task prepare -- <complete-task-paths>`, `task verify -- <complete-task-paths>`, and parallel independent read-only `spec-review` + `code-review`; report actual statuses and `record_path`.

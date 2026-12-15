# Proposal

## Why

Concurrent two-shopper grocery trips currently suffer from three PWA-only regressions:

1. **False conflict errors and inverted retry:** When two shoppers check the same item or an item's version drifts without a demand change, the backend returns HTTP `409` with authoritative `current` state. `pwa/src/components/planner/grocery-list/useGroceryRowSync.ts` ignores `error.current`, forces an extra `getSchedule(...)` read, applies the authoritative checked state, and still rethrows—leaving an already-checked row displaying `"Couldn't save · Tap to retry"` whose tap computes `!true === false` and unchecks the item. `pwa/src/components/planner/grocery-list/useGroceryExtras.ts` has the same `409` error bug on `{ checked }` mutations and displays mismatched recovery copy (`"Could not save. Refreshing; try again."`).
2. **Stale live updates requiring exit and re-entry:** `pwa/src/hooks/useScheduleStream.ts` does not recover an `EventSource` that enters `EventSource.CLOSED` on mobile 5G drops or proxy timeouts (nor check it on `online` / `visibilitychange` / `pageshow`), `pwa/src/store/week/groceryActions.ts` `refreshGroceries()` discards fresh responses whenever `usePlannerStore.getState().groceryState !== checks` (reference inequality during active tapping), and `pwa/src/hooks/stream/scheduleStreamHandlers.ts` triggers a redundant `refreshGroceries()` on same-version self-echoes.
3. **Screen sleeping while shopping:** Mobile fullscreen `GroceryList` (`!isEmbedded`) does not hold a Screen Wake Lock, even though Cook's Mode already uses `useScreenWakeLock`.

## Outcome and Scope

- **Observable outcome:**
  - Two shoppers concurrently checking recipe rows or extras converge cleanly without false error banners, inverted retries, or redundant reads; check-only version drift silently retries once; quantity/demand changes reconcile unchecked with the updated quantity and an honest inline `"Updated · Tap to check"` notice; genuine uncommitted save failures revert to authoritative state and persist `"Couldn't save · Tap to retry"` until retried, resolved remotely, or the week changes.
  - `useScheduleStream` recovers closed `EventSource` connections with bounded exponential backoff + jitter and immediate closed-stream recovery on `online`, `visibilitychange`, and persisted `pageshow`; `refreshGroceries()` reconciles fresh snapshots during active tapping; same-version `grocery_updated` self-echoes skip redundant full-week reads; `useGroceryRowSync` runs a quiet fallback refresh while visible without passive header banners or loading spinners.
  - Mobile fullscreen `GroceryList` (`!isEmbedded`) acquires and maintains a Screen Wake Lock matching Cook's Mode, while embedded desktop split-view (`isEmbedded === true`) does not.
- **Boundary & exclusions:**
  - PWA and OpenSpec only: no changes to C# backend services, PostgreSQL schema, `specs/openapi.yaml`, or generated Kiota clients (`pwa/src/lib/api/generated/**`).
  - Aisle sorting and completed-aisle auto-collapse behavior remain unchanged.
  - No passive header sync banners or `isLoading` spinners during background grocery refreshes.
  - Genuine uncommitted save failures never auto-dismiss on a timer.

## What Changes

- Intent-aware `409` conflict classification and reconciliation for recipe-derived grocery rows (`pwa/src/lib/grocery/conflictReconciliation.ts`, `pwa/src/components/planner/grocery-list/useGroceryRowSync.ts`, `pwa/src/components/planner/grocery-list/GroceryRecipeRow.tsx`) and grocery extras (`pwa/src/components/planner/grocery-list/useGroceryExtras.ts`, `pwa/src/components/planner/grocery-list/GroceryExtraRow.tsx`, `pwa/src/components/planner/grocery-list/GroceryAisleSection.tsx`), plus EN/FR locale key `grocery.quantityUpdatedRetry`.
- Bounded `EventSource.CLOSED` reconnect with exponential backoff + jitter and immediate recovery on `online` / `visibilitychange` / persisted `pageshow` (`pwa/src/hooks/useScheduleStream.ts`), non-cancelling `refreshGroceries()` (`pwa/src/store/week/groceryActions.ts`), self-echo deduplication in `grocery_updated` (`pwa/src/hooks/stream/scheduleStreamHandlers.ts`), and quiet fallback refresh in `useGroceryRowSync.ts`.
- Shared `pwa/src/hooks/useScreenWakeLock.ts` promoted from Cook's Mode (`pwa/src/components/planner/CooksMode.tsx`) and enabled for fullscreen `GroceryList` (`!isEmbedded`).

## Capabilities

### New Capabilities

<!-- None: all behavioral changes belong to existing capabilities. -->

### Modified Capabilities

- `grocery-shopping`: Intent-aware `409` conflict reconciliation for recipe rows and extras, unified inline check-error/quantity-updated cues, auto-clearing on remote resolution, and mobile fullscreen Screen Wake Lock lifecycle.
- `household-live-updates`: Bounded `EventSource.CLOSED` reconnection with jittered backoff and resume/online recovery, non-cancelling `refreshGroceries()`, same-version `grocery_updated` echo deduplication, and silent grocery fallback polling.

## Impact

- Affected owners: `pwa/src/lib/grocery/`, `pwa/src/components/planner/grocery-list/`, `pwa/src/components/planner/GroceryList.tsx`, `pwa/src/components/planner/CooksMode.tsx`, `pwa/src/hooks/useScreenWakeLock.ts`, `pwa/src/hooks/useScheduleStream.ts`, `pwa/src/hooks/stream/scheduleStreamHandlers.ts`, `pwa/src/store/week/groceryActions.ts`, `pwa/src/locales/{en,fr}/grocery.json`, and `pwa/e2e/grocery.spec.ts`.
- No API contract, Kiota client, or backend service changes.

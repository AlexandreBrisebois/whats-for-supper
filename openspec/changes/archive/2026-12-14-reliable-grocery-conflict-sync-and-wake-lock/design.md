# Design

## Context and Existing Ownership

- **Recipe row sync (`pwa/src/components/planner/grocery-list/useGroceryRowSync.ts`)**: Uses `pwa/src/lib/grocery/rowState.ts` (`beginGroceryIntent`, `enqueueGroceryIntent`, `finishGroceryIntent`, `isLatestGroceryIntent`, `overlayGroceryIntents`, `rememberGroceryVersion`) to serialize per-row intentions and overlay pending local taps onto authoritative snapshots. Currently, any error triggers `getSchedule(weekOffset, reference, true)` and rethrows regardless of whether `GroceryMutationConflict.current` already resolved or matched the shopper's intent.
- **Extra row sync (`pwa/src/components/planner/grocery-list/useGroceryExtras.ts`)**: Uses `pwa/src/lib/api/grocery-extras.ts` and `useWeekStore` (`upsertGroceryExtra`, `removeGroceryExtra`, `setGroceryExtraPending`, `sync`). Currently, any `409` on `{ checked }` marks an error and triggers `sync()` even when `conflict.current` already matches the intended check or `conflict.absent` is true, and `GroceryExtraRow.tsx` displays `extraSaveError` (`"Could not save. Refreshing; try again."`) instead of `toggleSaveError`.
- **Stream & grocery store (`pwa/src/hooks/useScheduleStream.ts`, `pwa/src/hooks/stream/scheduleStreamHandlers.ts`, `pwa/src/store/week/groceryActions.ts`)**: `useScheduleStream` relies solely on native `EventSource` retry, which stops permanently when the browser transitions to `EventSource.CLOSED`. `refreshGroceries()` currently bails out on `usePlannerStore.getState().groceryState !== checks`, discarding fresh remote updates whenever a shopper taps during an in-flight refresh. `grocery_updated` unconditionally calls `refreshGroceries()` even on complete same-version self-echoes.
- **Screen Wake Lock (`pwa/src/components/planner/cooks-mode/useScreenWakeLock.ts`)**: Already implements acquire-on-mount, `visibilitychange` re-acquire, unmount-before-resolve release, and silent degradation for `CooksMode.tsx`.

## Decisions and Tradeoffs

1. **Pure zero-I/O conflict classifier (`pwa/src/lib/grocery/conflictReconciliation.ts`)**:
   - **Decision**: Extract `classifyRecipeRowConflict` and `classifyExtraCheckConflict` into a pure module with exact `BigInt` rational comparison (`n/d`) and demand-field checks (`demandIdentity`, `unitText`, `quantityComplete`, `quantity`).
   - **Tradeoff**: Avoids duplicating branchy conflict logic inside React hooks and allows exhaustive unit testing without mocking Zustand or Kiota.
2. **Direct `error.current` reconciliation before `getSchedule` fallback**:
   - **Decision**: When `toggleGroceryItem` throws `409` `grocery_conflict` with `error.current`, normalize `error.current.rows` via `normalizeGroceryItems` and apply `error.current` directly via `applyGrocerySnapshot`. Only fall back to `getSchedule(weekOffset, reference, true)` when `error.current` is absent or on `epoch_conflict` / network / unknown failure.
   - **Why**: Eliminates an extra round-trip on the common two-shopper collision path while preserving `epoch_conflict` and lost-reply recovery.
3. **Bounded single silent retry gated by latest intent**:
   - **Decision**: Only `retry_drift` from a `409` conflict (never HTTP `500` or network abort) triggers at most 1 silent retry, and only if `currentEpoch()` and `isLatestGroceryIntent(week, id, token)` (or per-extra token) still hold. If the shopper already tapped again, skip the retry so the queued newer intent executes against the fresh version.
4. **Auto-clearing stale row errors via derived memoization**:
   - **Decision**: Store the authoritative `{ rowVersion, checked }` (or extra `{ version, checked }`) alongside each error entry and filter out resolved/removed rows in `useMemo` when `authoritativeGroceryChecks`, `groceryItems`, or `groceryExtras` advance, without any auto-dismiss timer.
5. **Typed error kinds (`GroceryRowErrorKind`, `ExtraErrorKind`)**:
   - **Decision**: Pass `Map<string, GroceryRowErrorKind>` and `Map<string, ExtraErrorKind>` from hooks through `GroceryAisleSection.tsx` to `GroceryRecipeRow.tsx` and `GroceryExtraRow.tsx` so `GroceryRecipeRow` distinguishes `'save_error'` (`"Couldn't save · Tap to retry"`) from `'quantity_updated'` (`"Updated · Tap to check"`), and `GroceryExtraRow` renders unified check-error copy inside the checkbox button while keeping `extraSaveError` for rename/section/delete failures.
6. **Silent stream & refresh recovery**:
   - **Decision**: Keep `EventSource` error handling non-intrusive while `readyState !== EventSource.CLOSED`, and only schedule jittered exponential backoff (`2s -> 4s -> 8s -> 16s -> 30s`) when `CLOSED`, plus immediate closed-stream recovery on `online`, `visibilitychange`, and persisted `pageshow`. Remove the `groceryState !== checks` bailout in `refreshGroceries()` and skip redundant store writes on same-version `applyGrocerySnapshot` echoes while still flushing settled intents to `usePlannerStore`.
7. **Expand-migrate-contract Wake Lock promotion**:
   - **Decision**: Promote `useScreenWakeLock` to `pwa/src/hooks/useScreenWakeLock.ts`, update `CooksMode.tsx` and `GroceryList.tsx` (`useScreenWakeLock(!isEmbedded)`), and delete the old `cooks-mode/useScreenWakeLock.ts`.

## First Observable Slice

The smallest end-to-end vertical slice exercises `conflictReconciliation.ts` -> `useGroceryRowSync.ts` -> `GroceryRecipeRow.tsx` on a simulated `409` `grocery_conflict` where Shopper B already checked the item: `applyGrocerySnapshot` updates `useWeekStore` and `usePlannerStore`, `classifyRecipeRowConflict` returns `'convergent'`, and `GroceryList` renders the row checked with zero `grocery-item-error` and zero `getSchedule` fallback calls.

## State, Concurrency and Recovery

- **In-flight tap vs. background refresh**: `overlayGroceryIntents` preserves active local taps across `applyGrocerySnapshot`, and monotonic `groceryListVersion` (within the same `presentationEpoch`) rejects stale reads. Removing the `groceryState !== checks` bailout in `refreshGroceries()` lets other shoppers' updates land immediately without overwriting the active tap.
- **Same-row rapid taps**: `enqueueGroceryIntent` serializes mutations per `(week, rowId)` and `isLatestGroceryIntent` suppresses stale retries or error banners from superseded taps.
- **Unmount / week-change safety**: `mountedRef` and `weekStartDate` checks prevent late settlement from mutating state for a different week or unmounted component; Wake Lock release runs on unmount even if `navigator.wakeLock.request` resolves afterward.

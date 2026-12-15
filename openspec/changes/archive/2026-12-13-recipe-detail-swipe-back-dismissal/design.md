# Design

Refer to `openspec/changes/recipe-detail-swipe-back-dismissal/proposal.md` for motivation and bounded scope, and to `specs/recipe-library/spec.md` and `specs/grocery-shopping/spec.md` in this change for normative requirements.

## Context and Existing Ownership

### Observed Current Behavior

- `RecipeDetailSheet` (`pwa/src/components/recipes/RecipeDetailSheet.tsx`) is an overlay dialog rendered in four host contexts without creating a route transition:
  1. Recipes library and grocery source review: `pwa/src/app/(app)/recipes/experience/RecipesModalsSurface.tsx` (`detailRecipeId` state managed in `pwa/src/app/(app)/recipes/experience/useRecipesUrlPlanningContext.ts`, closed via `handleDetailSheetClose` in `pwa/src/app/(app)/recipes/experience/useRecipesSlotAssignment.ts`).
  2. Planner day cards: `pwa/src/app/(app)/planner/_components/PlannerDetailSheetOverlay.tsx` (`usePlannerOverlay` state in `pwa/src/lib/planner/plannerOverlay.ts`).
  3. Cook's Mode detail recovery: `pwa/src/components/planner/cooks-mode/CooksModeOverlays.tsx` (`showDetailId` state).
  4. Capture duplicate review: `pwa/src/components/capture/MinimalCapture.tsx` (`duplicateRecipeId` state).
- Tapping the Close (`X`) control, backdrop, or Escape invokes `actions.closeDetail` in `pwa/src/components/recipes/detail/useRecipeDetailActions.ts`, which gates dismissal on `!actionPendingRef.current` before calling `onClose`.
- Grocery list source links (`pwa/src/components/planner/grocery-list/RecipeSourcesRegion.tsx`) navigate with `<Link href="/recipes?open=<id>&reviewAmounts=true&sourceGroceryWeekOffset=...&sourceGroceryReferenceWeekStartDate=...">`. On narrow viewports, the active Planner/Grocery tab lives only in Zustand (`usePlannerStore.activeTab` in `pwa/src/store/plannerStore.ts`). Tapping `X` on a grocery-opened recipe runs `handleDetailSheetClose`, which calls `usePlannerStore.getState().setActiveTab('grocery')` and `router.replace(sourceGroceryReturn)`.
- Stacked overlays can mount above `RecipeDetailSheet`:
  - Nested inside `pwa/src/components/recipes/detail/RecipeDetailOverlays.tsx`: `OriginalPhotosViewer`, `CooksMode` (which can itself mount `CooksModeDishesDialog`, `CooksModePostDishDialog`, `OriginalPhotosViewer`, `RecipeImportIssueSheet`, and `RecipeDetailSheet` via `pwa/src/components/planner/cooks-mode/CooksModeOverlays.tsx`), `RecipeImportIssueSheet`, and `PairedDuplicateReviewSheet`.
  - Sibling planning sheets above detail in `pwa/src/app/(app)/recipes/experience/RecipesModalsSurface.tsx`: `PlanningDayChooser`, `AddOrReplaceSheet`, and `NonCookingReplacementConfirmation`.
- Browser history interception is already proven with Next.js App Router (`next@16.5.0`) in `pwa/src/components/planner/supper-servings/useSupperServingsDraft.ts`, which pushes a namespaced state field (`portionsDraft`) via `window.history.pushState({ ...window.history.state, portionsDraft: key }, '', window.location.href)` and coordinates `popstate` / `window.history.back()`.

## Decisions and Tradeoffs

### 1. Shared LIFO Overlay History Sentinel (Adopted) vs. URL `?open=` Routing

- **Chosen**: A single module-scoped LIFO overlay history manager (`pwa/src/lib/navigation/overlayHistory.ts`) with a React hook (`pwa/src/hooks/useOverlayBackDismiss.ts`). Each participating overlay pushes a same-URL history sentinel (`{ ...window.history.state, __wfsOverlay: token }`) on mount and delegates browser/gesture `popstate` exclusively to the topmost entry on the LIFO stack.
- **Alternative considered**: Driving `/recipes` detail state through URL `?open=<id>` via `pushState` and using a separate sentinel for Planner, Cook's Mode, and Capture.
- **Tradeoff**: The shared LIFO sentinel provides one consistent mechanism across all four `RecipeDetailSheet` hosts and all nested/sibling overlays, guarantees swipe-back executes each host's exact Close path (including grocery-return and pending-action guards), and avoids triggering `useSearchParams` churn in `useRecipesSearchSync` / `useRecipesUrlPlanningContext`. Deep-link URL routing enhancements remain cleanly deferred for future work.

### 2. Single Global `popstate` Coordinator (LIFO) vs. Independent Per-Modal Listeners

- **Chosen**: One shared `popstate` listener in `overlayHistory.ts` that pops and dismisses only `stack[stack.length - 1]`.
- **Why**: Independent `popstate` listeners in nested modals would all fire on a single swipe-back event and simultaneously dismiss both the top overlay (for example, `OriginalPhotosViewer` or `CooksMode`) and `RecipeDetailSheet` underneath.

### 3. Synchronous In-Place Close + Deferred Sentinel Cleanup vs. Async `history.back()`-First Close

- **Chosen**:
  - For ordinary in-place closes (`X`, backdrop, Escape, Move to bin), `onClose()` continues executing synchronously so UI dismissal is immediate and existing unit tests remain synchronous and deterministic.
  - On unmount, sentinel cleanup schedules a microtask (`queueMicrotask`) that checks two guards before calling `window.history.back()`:
    1. No StrictMode remount reused the same pending token in the same tick (preventing double `pushState` / spurious `popstate` in React 19 dev StrictMode).
    2. `window.history.state?.__wfsOverlay === token` still holds (so forward route navigations like `router.push('/planner?...')` from `Planned for ...` or completed meal assignment are never cancelled by unmount cleanup).
  - For closes that perform route replacement (`handleDetailSheetClose` calling `router.replace(sourceGroceryReturn)` on Grocery return), `overlayHistory.ts` exposes `runAfterOverlayHistoryClean(callback)`:
    - When dismissed via swipe-back (`popstate`), the sentinel is already popped, so `callback()` runs immediately and replaces the `/recipes?open=...` entry with `sourceGroceryReturn`.
    - When dismissed via `X`, backdrop, or Escape while the sentinel is still on top of `window.history`, `runAfterOverlayHistoryClean` triggers the sentinel `window.history.back()` pop and runs `callback()` once the `popstate` completes (with a short fallback timer if a headless test environment does not dispatch `popstate`). This eliminates the race where `router.replace` would overwrite the sentinel entry and the subsequent async `history.back()` would pop back to `/recipes?open=...`.
    - When no sentinel is active (for example, unit tests that mock `RecipeDetailSheet`), `callback()` runs synchronously.

### 4. Preserving Non-Interference with `useSupperServingsDraft` and Next.js Router State

- Every `pushState` spreads `...window.history.state` and writes only `__wfsOverlay`, preserving Next.js App Router internal state (`__NA`, tree state) and `useSupperServingsDraft`'s `portionsDraft` key.
- Pending-save guard: `useRecipeDetailActions` exposes a ref-backed `isActionPending()` getter (`() => actionPendingRef.current`). If `popstate` fires while `canDismiss()` returns `false`, `overlayHistory.ts` re-pushes `{ ...window.history.state, __wfsOverlay: top.token }` and keeps the detail sheet open, matching `X`.
- Inline editing (`isEditing`): `RecipeDetailToolbar` keeps `X` active while editing and closes the sheet while preserving recoverable drafts; `RecipeDetailSheet` does not block `canDismiss` on `isEditing`, so swipe-back matches `X`.

## First Observable Slice

- **Entry point**: Navigate `/home` -> `/recipes`, open a recipe detail sheet (`RecipeDetailSheet`), and trigger browser back (`page.goBack()` / `popstate`).
- **Affected layers**: `pwa/src/lib/navigation/overlayHistory.ts` -> `pwa/src/hooks/useOverlayBackDismiss.ts` -> `pwa/src/components/recipes/RecipeDetailSheet.tsx` + `pwa/src/components/recipes/detail/useRecipeDetailActions.ts`.
- **Observable result**: Detail dismisses back to mounted `/recipes` (retaining view mode, scroll/stack position, search/filters, and focus) instead of navigating to `/home`; a second back gesture navigates to `/home`.
- **Integration boundary**: Real Next.js App Router history in Playwright (`page.goBack()`), plus unit tests exercising real `window.history` / `popstate` transitions in jsdom. Subsequent slices layer Grocery source return coordination (`useRecipesSlotAssignment.ts`), nested/sibling overlay registration (`OriginalPhotosViewer`, `CooksMode`, `CooksModeOverlays`, `RecipeImportIssueSheet`, `PairedDuplicateReviewSheet`, `PlanningDayChooser`, `AddOrReplaceSheet`, `NonCookingReplacementConfirmation`), and cross-host verification (Planner, Cook's Mode, Capture).

## State, Concurrency and Recovery

### Overlay History State Machine

- **States**: `idle` (stack empty) -> `armed(token)` (`pushState` sentinel active at stack top) -> `poppingProgrammatically` (sentinel popped via `X`/unmount, ignoring that single `popstate` and flushing any queued `runAfterOverlayHistoryClean` callback) -> `idle` or previous `armed(parentToken)`.
- **Invariants**:
  1. Stack order strictly matches the order of active `__wfsOverlay` sentinel entries in `window.history`.
  2. One user `popstate` event dismisses at most one overlay (the topmost registered entry).
  3. Unmounting an overlay after a forward route navigation (`window.history.state?.__wfsOverlay !== token`) never calls `window.history.back()`.
  4. Closing via `X` / backdrop / Escape leaves zero orphaned `__wfsOverlay` entries behind on the current route.
  5. Closing a grocery-source detail via `X` or swipe-back always activates `usePlannerStore.activeTab = 'grocery'` and replaces the `/recipes?open=...` entry with `sourceGroceryReturn` after any sentinel pop completes.
- **Preservation boundaries**:
  - `pwa/src/app/(app)/recipes/experience/useRecipesBrowseCollection.ts` and `useRecipesSearchController.ts` must see no dismissal-triggered refetch or collection reset.
  - `pwa/src/components/planner/supper-servings/useSupperServingsDraft.ts` `popstate` departure guard on `/planner` must remain unaffected.
  - Existing forward navigations (`Planned` button, `handleConfirmReplaceMeal`, `handleConfirmAddDish`, `handleDayChooserSelect`, `hostingBackUrl`) must land on `/planner` without bouncing back.

## User Experience

- **Consistency**: On touch phones (iOS Safari / Android PWA edge swipe) and desktop browsers (Back button / Alt+Left), going back while viewing recipe detail behaves identically to tapping the visible Close (`X`) control.
- **Layered predictability**: When a user drills from Recipe Detail into Original Photos, Cook's Mode, a Cook's Mode sub-sheet, Import Issue reporting, Paired Duplicate review, or a Planning confirmation sheet, each back gesture peels off one layer at a time.
- **Focus and accessibility**: Because `popstate` invokes the same `actions.closeDetail` / overlay `onClose` callbacks as `X`, existing focus restoration (`useDialogFocus`, `restoreDetailReturnFocus`, `originalButtonRef`) and ARIA/inert handling work identically for both triggers.

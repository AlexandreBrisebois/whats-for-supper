# Proposal

## Why

Opening a recipe detail sheet (`RecipeDetailSheet`) does not participate in browser history. When a household member opens recipe detail from `/recipes` (after navigating there from `/home`) and performs a native browser or mobile swipe-back gesture, the browser pops `/recipes` and takes them back to `/home` instead of dismissing the detail sheet back to the `/recipes` page they were on. The same mismatch occurs across every host that mounts `RecipeDetailSheet` (Planner day cards, Cook's Mode detail recovery, Capture duplicate preview), and when opening a source recipe from the Grocery list (`/recipes?open=<id>&reviewAmounts=true&sourceGroceryWeekOffset=...`), where swiping back bypasses the Close handler that restores the Grocery tab and source week.

## Outcome and Scope

### Reproducible Defect

- On `/recipes`, `handleCardTap` / `handleStackCardTap` in `pwa/src/app/(app)/recipes/experience/useRecipesUrlPlanningContext.ts` only updates React state (`detailRecipeId`), pushing no history entry. Swiping back leaves `/recipes` for the previous route (such as `/home`) instead of matching the Close (`X`) button.
- On `/planner` (`PlannerDetailSheetOverlay`), inside Cook's Mode (`CooksModeOverlays`), and on `/capture` (`MinimalCapture`), `RecipeDetailSheet` opens purely in React state; swiping back leaves the host route instead of dismissing the detail sheet.
- On `/recipes?open=<id>&reviewAmounts=true&sourceGroceryWeekOffset=...&sourceGroceryReferenceWeekStartDate=...` opened from Grocery list sources (`RecipeSourcesRegion`), tapping `X` runs `handleDetailSheetClose` (`usePlannerStore.getState().setActiveTab('grocery')` + `router.replace(sourceGroceryReturn)`), whereas swiping back pops history without running that dismissal handler (losing the Grocery tab if state reset or landing on an unintended prior entry).

### Intended Correction

- Browser back / mobile edge swipe-back while `RecipeDetailSheet` is open SHALL match tapping the Close (`X`) control across every host that mounts `RecipeDetailSheet` (`/recipes`, Grocery source review, `/planner` day cards, Cook's Mode detail, and `/capture` duplicate preview), including while inline editing is active (closing the sheet and retaining recoverable drafts just like `X`).
- When a nested or sibling overlay is open on top of `RecipeDetailSheet` (`OriginalPhotosViewer`, `CooksMode` and its sub-overlays, `RecipeImportIssueSheet`, `PairedDuplicateReviewSheet`, `PlanningDayChooser`, `AddOrReplaceSheet`, `NonCookingReplacementConfirmation`), swiping back SHALL dismiss only the topmost active overlay first, keeping `RecipeDetailSheet` open underneath until a subsequent back gesture dismisses it.
- Closing via `X`, backdrop, or Escape SHALL leave browser history clean so the next back gesture navigates naturally without requiring an extra swipe.

### Nearby Behavior That Must Remain Working

- Dismissing detail from `/recipes` keeps mounted search query, filters, view mode (stack/list), scroll/stack position, continuation, and connected trigger focus without issuing a dismissal-triggered collection fetch.
- Forward navigation from inside detail (such as `Planned for ...` opening Planner, or completing meal assignment into Planner) MUST NOT be cancelled or reversed by overlay unmount cleanup.
- Pending save guards (`actionPendingRef`) block dismissal identically for both `X` and swipe-back.
- Existing `useSupperServingsDraft` history guards on `/planner` continue working without state key collision.

### Exclusions (Future Work)

- Changing deep-link URL routing or Home-originated `/recipes?open=<id>` return destinations (for example, Capture Activity deep links) is deferred to future deep-linking work; existing `/recipes?open=<id>` deep-link Close behavior remains unchanged.
- Non-detail modal sheets unrelated to `RecipeDetailSheet` (such as standalone filters or recycle bin) are out of scope.

## What Changes

- Coordinate `RecipeDetailSheet` and overlays stacked above it with browser history using a shared LIFO overlay history manager so browser/swipe-back executes the topmost overlay's close path (matching its `X` button).
- Ensure grocery-source recipe detail dismissal via browser/swipe-back invokes the same grocery-return close behavior as `X`, restoring the Grocery tab and source week without leaving stale sentinel entries or racing `router.replace`.
- Preserve clean history on explicit `X` / backdrop / Escape dismissal and during forward route navigation out of detail.

## Capabilities

### New Capabilities

<!-- None: behavior belongs to existing durable capabilities `recipe-library` and `grocery-shopping`. -->

### Modified Capabilities

- `recipe-library`: Extend recipe detail dismissal and grocery-source review dismissal requirements so native browser/gesture back matches Close (`X`) across all recipe detail hosts, dismisses topmost stacked overlays first, preserves mounted state/focus, respects pending-action guards, and leaves forward navigation unaffected.
- `grocery-shopping`: Clarify grocery-source recipe consultation return so dismissing via either Close or browser/gesture back restores the source grocery week and shopping tab/state without a write.

## Impact

- **Frontend navigation / overlay layer**: New shared overlay history utility/hook under `pwa/src/lib/navigation/` (or `pwa/src/hooks/`), wired into `pwa/src/components/recipes/RecipeDetailSheet.tsx`, `pwa/src/components/recipes/detail/RecipeDetailOverlays.tsx`, `pwa/src/components/planner/CooksMode.tsx`, `pwa/src/components/planner/cooks-mode/CooksModeOverlays.tsx`, and detail-layer sibling sheets in `pwa/src/app/(app)/recipes/experience/RecipesModalsSurface.tsx`.
- **Grocery source close handoff**: `pwa/src/app/(app)/recipes/experience/useRecipesSlotAssignment.ts` (avoiding `history.back()` vs `router.replace()` races on `X` and swipe-back).
- **Tests**: Unit tests for the LIFO overlay history manager, `RecipeDetailSheet`, and `/recipes` grocery-source return; Playwright E2E coverage for `/recipes` swipe-back, Grocery list -> detail -> swipe-back, Planner day-card detail -> swipe-back, nested overlay -> swipe-back, and forward navigation from detail.
- **Backend / OpenAPI / Database**: None (client-side PWA navigation only).

# Design

## Context and Existing Ownership

Refer to `proposal.md` for motivation and scope, and `specs/grocery-shopping/spec.md` for normative behavior.

### Observed Source Owners & Seams

- **Media Query Hook:** `pwa/src/hooks/useMediaQuery.ts` uses `useSyncExternalStore` over `window.matchMedia(query)` (defaulting to `false` on SSR). `pwa/src/app/(app)/planner/_components/usePlannerController.ts` already uses `useMediaQuery('(min-width: 1024px)')` for wide/desktop layout gating.
- **Suggestion Hook:** `pwa/src/components/planner/grocery-list/useExtraSuggestions.ts` debounces calls to `suggestGroceryExtraNames(query)` (`GET /api/grocery-extras/suggestions`) whenever `composerIsEligible && composerFocused && query.length >= 2`, manages `suggestions`, `suggestionsOpen`, `suggestionError`, and `activeSuggestion`, and handles keyboard navigation.
- **Composer Wiring & UI:** `pwa/src/components/planner/grocery-list/useGroceryExtras.ts` computes `composerIsEligible` (current week only) and passes it to `useExtraSuggestions`. `pwa/src/components/planner/grocery-list/GroceryExtraComposer.tsx` renders the `<input>` unconditionally with `role="combobox"`, `aria-autocomplete="list"`, `aria-controls`, `aria-expanded`, `aria-activedescendant`, and renders the floating `<ul>` tray and `suggestionError` alert.
- **Existing Tests:**
  - Unit tests: `pwa/src/components/planner/grocery-list/useGroceryExtras.test.ts` and `pwa/src/components/planner/GroceryList.refinement.test.tsx`.
  - E2E tests: `pwa/e2e/grocery.spec.ts` (note line 157 sets viewport `320x500` and currently queries `composer.getByRole('combobox')`, which will become `getByRole('textbox')` on phone viewports) and `pwa/e2e/demo-reset.spec.ts`.

## Decisions and Tradeoffs

### 1. How to Detect "Desktop Experience"

- **Option A — Width only (`(min-width: 1024px)`):** Matches `usePlannerController.ts`'s wide layout breakpoint, but enables the custom combobox tray on landscape tablets with touch keyboards (where native on-screen keyboard autocomplete still collides).
- **Option B — Wide viewport + hover-capable fine pointer (`(min-width: 1024px) and (hover: hover) and (pointer: fine)`):** Accurately targets desktop/laptop browsers with mouse + hardware keyboard, excludes phones in both portrait and landscape and touch-primary tablets, and matches Playwright's default Desktop Chromium environment (`1280x720`, fine pointer, hover).
- **Strong Recommendation: Option B.** Directly solves the root cause (on-screen mobile/touch keyboard collision) while preserving desktop autocomplete cleanly. Define a named constant `DESKTOP_SUGGESTIONS_MEDIA_QUERY = '(min-width: 1024px) and (hover: hover) and (pointer: fine)'` in `useExtraSuggestions.ts` (and guard `typeof window !== 'undefined' && typeof window.matchMedia === 'function'` inside `useMediaQuery.ts` if needed so environments without `matchMedia` fail closed to `false`).

### 2. Single Owner for Eligibility Gating (`Design-It-Twice`)

- **Shape A — Gate only inside `GroceryExtraComposer.tsx` UI rendering:** `useExtraSuggestions` still fires `/api/grocery-extras/suggestions` on phones and wastes network/battery while hiding the tray.
- **Shape B — Gate inside `useExtraSuggestions` and pass `suggestionsEnabled: boolean` to `GroceryExtraComposer`:**
  - `useExtraSuggestions` reads `const isDesktop = useMediaQuery(DESKTOP_SUGGESTIONS_MEDIA_QUERY);` and computes `const suggestionsEnabled = composerIsEligible && isDesktop;`.
  - When `!suggestionsEnabled`, the lookup `useEffect` immediately clears `suggestions`, `suggestionsOpen`, `activeSuggestion`, and `suggestionError` and increments `suggestionGeneration.current` (cancelling any in-flight lookup from a resize transition) without calling `suggestGroceryExtraNames`.
  - `GroceryExtraComposer` receives `suggestionsEnabled: boolean`: when `false`, it omits `role="combobox"`, `aria-autocomplete`, `aria-controls`, `aria-expanded`, `aria-activedescendant`, the `<ul>` listbox, the `sr-only` suggestion-count status, and `suggestionError` alert—rendering a clean native `<input type="text">` whose `Enter` submits the form directly.
- **Strong Recommendation: Shape B.** One single source of truth (`suggestionsEnabled`) prevents both wasted phone network requests and mobile combobox ARIA/keyboard interference.

## First Observable Slice

A single bounded vertical slice covers the entire change cleanly:

1. Gate `useExtraSuggestions` on `useMediaQuery('(min-width: 1024px) and (hover: hover) and (pointer: fine)')`, expose `suggestionsEnabled` through `useGroceryExtras` and `GroceryList` into `GroceryExtraComposer`, and render plain `<input type="text">` semantics when `suggestionsEnabled === false`.
2. Verify in unit tests (`useGroceryExtras.test.ts`, `GroceryList.refinement.test.tsx`) for both desktop (`matches: true`) and mobile/touch (`matches: false`, including desktop-to-mobile resize while open) and in Playwright E2E (`pwa/e2e/grocery.spec.ts`) across both `320x500` mobile and `1280x720` desktop viewports.

## User Experience

- **Desktop (`>= 1024px`, `hover: hover`, `pointer: fine`):** Unchanged Shared Table / Family Cookbook experience—upward 3-row compact tray, `ArrowUp`/`ArrowDown`/`Enter`/`Escape`, mouse selection, and `role="combobox"`/`role="listbox"` WCAG 2.2 AA semantics.
- **Phone & touch devices:** The bottom composer remains visually identical (`min-h-12` input + `48x48` Add button) with no floating overlay, no suggestion-error alert banner, and no `role="combobox"` overriding native OS keyboard predictions or submission.
- **Existing visual design artifacts:** No layout, color, typography, or token changes are introduced; no updates to `docs/design/visual-language/designs/` are required.

## Compatibility, Rollout and Reversal

- **Backend & OpenAPI:** `GET /api/grocery-extras/suggestions` and `specs/openapi.yaml` remain completely unchanged, preserving full compatibility for desktop clients and any external callers.
- **Reversal:** Removing the `isDesktop` media-query gate in `useExtraSuggestions.ts` restores mobile suggestions immediately with zero data or API migration.

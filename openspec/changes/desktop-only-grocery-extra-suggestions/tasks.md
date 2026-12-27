# Tasks

## 1. Gate Grocery Extra Suggestions to Desktop Experiences

**Outcome and scenarios:** Restrict `GET /api/grocery-extras/suggestions` lookups, upward suggestion tray, suggestion-unavailable alert, and combobox ARIA attributes to desktop experiences (`(min-width: 1024px) and (hover: hover) and (pointer: fine)`), rendering a clean native text input on phone and touch viewports while keeping desktop suggestions unchanged. Covers `grocery-shopping` (*Suggest previously used extra names without replacing free text* and *Present bottom-composer suggestions accessibly above the field*).
**Owners and boundaries:**
- `pwa/src/hooks/useMediaQuery.ts` (optional `matchMedia` existence guard if absent in test/SSR)
- `pwa/src/components/planner/grocery-list/useExtraSuggestions.ts`
- `pwa/src/components/planner/grocery-list/useGroceryExtras.ts`
- `pwa/src/components/planner/grocery-list/GroceryExtraComposer.tsx`
- `pwa/src/components/planner/GroceryList.tsx`
- `pwa/src/components/planner/grocery-list/useGroceryExtras.test.ts`
- `pwa/src/components/planner/GroceryList.refinement.test.tsx`
- `pwa/e2e/grocery.spec.ts` (and `pwa/e2e/demo-reset.spec.ts` if affected by mobile textbox role)
**Dependencies and prerequisites:** None. Backend `GET /api/grocery-extras/suggestions` (`api/src/RecipeApi/Controllers/GroceryExtrasController.cs`), `specs/openapi.yaml`, and `pwa/e2e/mock-api/routes/grocery.ts` remain unchanged.
**Acceptance boundary:** Vitest unit tests exercising `useExtraSuggestions`, `useGroceryExtras`, and `GroceryList` under mocked `window.matchMedia` for desktop (`matches: true`), mobile/touch (`matches: false`), and live resize transitions; Playwright E2E (`pwa/e2e/grocery.spec.ts`) exercising real browser media-query matching on both `320x500` mobile and `1280x720` desktop viewports against `pwa/e2e/mock-api/routes/grocery.ts` (`GET /api/grocery-extras/suggestions`).

- [ ] 1.1 Add red unit tests in `pwa/src/components/planner/grocery-list/useGroceryExtras.test.ts` and `pwa/src/components/planner/GroceryList.refinement.test.tsx` verifying: (a) when `(min-width: 1024px) and (hover: hover) and (pointer: fine)` does not match, typing 2+ characters triggers zero `suggestGroceryExtraNames` calls, renders `role="textbox"` without `role="combobox"`/`aria-autocomplete`/`aria-controls`/floating listbox or suggestion error alert, and allows free-text submission; (b) when the desktop media query matches, debounced suggestions, 3-item upward tray, keyboard selection, and `role="combobox"` work as before; and (c) transitioning from desktop to mobile while the tray is open immediately closes the tray, invalidates in-flight lookups, and preserves typed text; run `pnpm --dir pwa test -- src/components/planner/grocery-list/useGroceryExtras.test.ts src/components/planner/GroceryList.refinement.test.tsx` and observe behavioral failure.
- [ ] 1.2 Implement `DESKTOP_SUGGESTIONS_MEDIA_QUERY = '(min-width: 1024px) and (hover: hover) and (pointer: fine)'` gating in `pwa/src/components/planner/grocery-list/useExtraSuggestions.ts` via `useMediaQuery`, return `suggestionsEnabled`, thread it through `useGroceryExtras.ts` and `GroceryList.tsx` into `GroceryExtraComposer.tsx`, and render plain `<input type="text">` semantics (omitting combobox ARIA attributes, listbox, suggestion status, and suggestion-error alert) when `!suggestionsEnabled`; rerun `pnpm --dir pwa test -- src/components/planner/grocery-list/useGroceryExtras.test.ts src/components/planner/GroceryList.refinement.test.tsx` and all `GroceryList*.test.tsx` tests to green.
- [ ] 1.3 Update `pwa/e2e/grocery.spec.ts` (including updating the `320x500` mobile test at line 157 to assert `getByRole('textbox')`, zero `GET /api/grocery-extras/suggestions` requests, and no suggestion tray, plus verifying desktop `1280x720` retains `getByRole('combobox')` and suggestion tray behavior against `pwa/e2e/mock-api/routes/grocery.ts`), check `pwa/e2e/demo-reset.spec.ts` for any mobile combobox locator, and run `pnpm --dir pwa exec playwright test e2e/grocery.spec.ts`.

## 2. Final Integration and Verification

- [ ] 2.1 Reconcile every scenario in `specs/grocery-shopping/spec.md` against passing unit and Playwright evidence, run `task typecheck`, review the complete `git diff`, and run `task verify` across the changed PWA paths, recording final statuses and `record_path`.

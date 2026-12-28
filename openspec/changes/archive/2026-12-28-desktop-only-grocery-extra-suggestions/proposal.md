# Proposal

## Why

**Priority tier:** `P1 Should-Have`

On phones and touch devices, the grocery extra suggestion tray (`GET /api/grocery-extras/suggestions` rendered by `pwa/src/components/planner/grocery-list/GroceryExtraComposer.tsx`) collides with the native mobile keyboard's own autocomplete/autocorrect bar and periodically fails or surfaces noisy fallback alerts—turning quick one-handed grocery entry into friction. Grounded in `docs/design/creative-direction-north-star.md` (*Carry the work, preserve choice* and *Make room for real life*), keeping extra name suggestions strictly on desktop experiences lets phone shoppers type and add extras smoothly with their native keyboard while preserving keyboard-driven autocomplete on desktop.

Today, `pwa/src/components/planner/grocery-list/useExtraSuggestions.ts` triggers debounced `/api/grocery-extras/suggestions` lookups unconditionally on all viewports and pointer types whenever the current-week composer is focused with 2+ non-whitespace characters, and `GroceryExtraComposer.tsx` unconditionally applies `role="combobox"` / `aria-autocomplete="list"` and renders the floating `<ul>` tray above the field.

## Outcome and Scope

Success is established when:

1. On **desktop experiences** (wide viewport with fine hover-capable pointer, `(min-width: 1024px) and (hover: hover) and (pointer: fine)`), current-week grocery extra suggestions continue working identically: debounced `GET /api/grocery-extras/suggestions` lookup at 2+ characters, upward suggestion tray of at most 3 items, keyboard navigation (`ArrowDown`/`ArrowUp`/`Enter`/`Escape`), mouse selection, and standard combobox/listbox accessibility semantics.
2. On **non-desktop experiences** (phones, narrow viewports, or coarse/touch-primary devices), the composer behaves as a clean plain text input: it issues **no** `/api/grocery-extras/suggestions` network requests, renders **no** suggestion tray or suggestion-unavailable error alert, omits `role="combobox"` / `aria-autocomplete="list"` / `aria-controls` / `aria-expanded`, and leaves native OS keyboard autocomplete and free-text extra submission completely unobstructed.
3. Backend `/api/grocery-extras/suggestions` (`api/src/RecipeApi/Controllers/GroceryExtrasController.cs`), its OpenAPI contract (`specs/openapi/paths/grocery-extras.yaml`), and all grocery extra create/edit/check/remove/rollover behaviors remain unchanged.

### Explicit Deferrals

- **Diagnosing intermittent `/api/grocery-extras/suggestions` backend latency or failures:** Out of scope for this UX scoping change; if desktop suggestion reliability issues persist, investigate and track them separately as a GitHub issue.
- **User preference toggle to force suggestions on mobile:** Intentionally omitted to avoid adding settings clutter for a single text field.

## What Changes

- Restrict client-side grocery extra suggestion lookups, suggestion tray rendering, and combobox ARIA attributes in `pwa/src/components/planner/grocery-list/` to desktop environments only.
- Update `openspec/specs/grocery-shopping/spec.md` requirements for extra name suggestions and bottom-composer presentation to scope autocomplete to desktop experiences and guarantee zero suggestion requests or combobox overlays on phone/touch viewports.
- Keep `GET /api/grocery-extras/suggestions` and `specs/openapi.yaml` unchanged.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `grocery-shopping`: Restrict previously-used extra name autocomplete lookups, combobox semantics, and suggestion tray presentation to desktop experiences while keeping phone/touch entry a clean native free-text input with zero suggestion requests.

## Impact

- **PWA (`pwa/`):** `pwa/src/components/planner/grocery-list/useExtraSuggestions.ts`, `pwa/src/components/planner/grocery-list/useGroceryExtras.ts`, `pwa/src/components/planner/grocery-list/GroceryExtraComposer.tsx`, `pwa/src/components/planner/GroceryList.tsx`, unit tests (`GroceryList.refinement.test.tsx`, `useGroceryExtras.test.ts`), and applicable Playwright E2E specs.
- **API & OpenAPI (`api/`, `specs/`):** No backend, database, or OpenAPI contract changes.

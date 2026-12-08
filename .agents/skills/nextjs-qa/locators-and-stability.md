# Locators and E2E Test Stability

Use WFS's shared Playwright fixtures, deterministic clock helpers, stable locators, and
timer-free synchronization when writing or diagnosing E2E specs.

## Shared Fixtures & Deterministic Time

- **Always import from fixtures:** Use `import { test, expect } from './fixtures'`
  ([fixtures.ts](../../../pwa/e2e/fixtures.ts)), never `@playwright/test` directly in
  mocked specs, so `runAsDefaultRoutes` and unhandled-route guards apply.
- **Pin deployment dates:** Use `pinCivilDate`
  ([date-only-clock.ts](../../../pwa/e2e/date-only-clock.ts)) for Deployment Calendar
  determinism rather than relying on host local midnight.
- **Isolated ports & CI parity:** Use `WFS_PWA_PORT` in isolated worktrees or
  `task test:e2e:reuse-server` against a running local server, and verify production
  build/origin behavior with `task test:e2e:ci -- <spec>`.

## Locator Hierarchy & Shared Helpers

1. **Interactions:** `page.getByTestId('...')` (mandatory for clickable/input controls).
2. **Accessibility assertions:** `page.getByRole('...', { name })` and
   [landmarks.ts](../../../pwa/e2e/helpers/landmarks.ts) to verify semantic role, name,
   and state.
3. **Visual & contrast contract:** Use `assertCookbookVisualA11y` in
   [visual-a11y-contract.ts](../../../pwa/e2e/visual-a11y-contract.ts) across Standard
   (`aa`) and High Contrast (`aaa`), `>= 48px` targets, and `320px`/`200%` EN/FR reflow.
4. **Forbidden:** Generated CSS classes or brittle DOM child paths (e.g., `div:nth-child(2)`).

Reuse domain helpers under `pwa/e2e/helpers/` (`auth.ts`, `planner-helpers.ts`,
`home-recipe-helpers.ts`, `unified-recipes-helpers.ts`, `supper-servings-helpers.ts`,
`stack-swipe.ts`) instead of duplicating setup steps across specs.

## Diagnosing "Element Not Found"

1. **Test ID:** Confirm the component renders the expected `data-testid`.
2. **Mock / Kiota Payload:** Verify the domain route mock returns valid OpenAPI-shaped
   data (a subtle schema mismatch causes silent Kiota parsing failures).
3. **Upstream State:** Check whether a prior click/API mutation failed (e.g., 400/409/412)
   and blocked navigation or rendered an error banner instead.

## Timer-Free Synchronization

- Never add `page.waitForTimeout(...)` calls to Playwright specs.
- Use `waitForAnimationsToSettle(target)` and `waitForStableBox(locator)` from
  [animations.ts](../../../pwa/e2e/helpers/animations.ts) for CSS transitions, fonts,
  and Framer Motion spring layouts.

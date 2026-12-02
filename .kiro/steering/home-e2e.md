---
inclusion: manual
---

# Conditional home E2E reference

Load only for home-page Playwright work. This reference describes Home's
browser-originated hydration and Playwright mocking; check current source before
relying on implementation details.

## E2E testing constraints — Client `/home` + Playwright

### Cookie-only auth and browser-originated requests

`/home` is a `'use client'` page (consistent with all other `(app)` routes). `RootLayout` reads the incoming `x-family-member-id` cookie on the server (`cookies()` from `next/headers`) with zero Node-side backend API calls and passes `initialMemberId` into `IdentityValidator` / `familyStore`.

Because all household, schedule, and active Go-To fetches originate in the browser, **Playwright `page.route()` intercepts every API call on `/home`**. Do not seed `localStorage` `family-storage` or perform `/onboarding` hops to prime client identity — use the shared cookie helper (`pwa/e2e/helpers/auth.ts`) or `page.context().addCookies()` with `x-family-member-id` (`httpOnly: true` supported).

### Mocking `/home` state

- Initial Home state (`tonight-pivot-card`, `tonight-menu-card`, `cooked-success-card`) can be mocked directly via `page.route()` on the schedule/bootstrap endpoints (derived from unified `useWeekStore` + `selectTodayState`) or reached through UI interactions.
- When testing state transitions through the UI:
  - To reach `TonightPivotCard` from a planned meal: skip via the recovery dialog (`skip-tonight-btn` -> `recovery-action-order-in` -> `recovery-action-tomorrow`).
  - To reach `CookedSuccessCard`: open Cook's Mode (`cook-mode-btn`), step through all steps (`cooks-mode-step-next`), and click "Done" on the last step (`cooked-btn` was removed in Phase 14).
- Active GOTO readiness transitions are driven by SSE `recipe_ready` events rather than `/api/recipes/*/status` polling.

### `NEXT_PUBLIC_API_BASE_URL` in test mode

In the Playwright test environment, `NEXT_PUBLIC_API_BASE_URL=http://127.0.0.1:5001` (set in `playwright.config.ts`). This means the Kiota client calls the backend directly — not through the `/backend` Next.js proxy. Route matchers use `\/(?:backend\/)?api\/...` or pathname predicates so they match both paths.

### Checklist before writing new E2E tests for home

1. Seed member identity with `x-family-member-id` cookie only (via `setMemberCookie(page, memberId)` in `pwa/e2e/helpers/auth.ts`); never add `family-storage` `localStorage` scripts.
2. Does the test assert on `tonight-pivot-card`? -> Mock an empty schedule or transition via the skip flow.
3. Does the test need to mark a meal as cooked? -> Go through Cook's Mode (`cook-mode-btn` -> step through -> "Done"). Do not look for `cooked-btn`.
4. Does the test assert on `confirm-goto-btn`? -> The button is **always rendered**. Use `toBeDisabled()` when no ready GOTO exists, `toBeEnabled()` when one does. Do not assert on its absence.

# Frontend Mocking Strategy

Playwright route handlers under `pwa/e2e/mock-api/routes/` and the global interceptor in
[fixtures.ts](../../../pwa/e2e/fixtures.ts) define the frontend E2E network boundary.
They are not a standalone mock server.

## Modular Domain Mocks & System Boundaries

- **DO MOCK:** Browser-originated API requests at the network boundary using Playwright
  handlers aligned with `specs/openapi.yaml`.
- **DO NOT MOCK:** Internal React components, custom hooks, Zustand stores, or React
  Context providers in E2E specs.

`setupCommonRoutes` in [mock-api.ts](../../../pwa/e2e/mock-api.ts) composes modular
domain route modules under `pwa/e2e/mock-api/routes/` (`bootstrap`, `discovery`,
`family`, `grocery`, `hosting-guest`, `hosting-host`, `management`, `recipes`,
`schedule`, `system-capture`) and SSE helpers in
[sse.ts](../../../pwa/e2e/mock-api/sse.ts) (`mockSseWith*`). Edit the owning domain
route module rather than bloating `mock-api.ts` so `test_ops.py` keeps E2E impact
narrowed to affected suites.

## Kiota Parity, Builders & Precedence

- **Schema & GUID compliance:** Construct payloads with
  [builders.ts](../../../pwa/src/testing/builders.ts) (`pwa/src/testing/builders/<domain>.ts`)
  and [mock-ids.ts](../../../pwa/src/testing/mock-ids.ts) (`MOCK_IDS`, checked by
  `task agent:drift:mocks`). Because the frontend uses Kiota-generated SDK clients, minor
  field/type mismatches fail parsing silently at runtime.
- **Route precedence & fail-closed boundary:** `setupCommonRoutes` registers defaults inside
  `runAsDefaultRoutes` ([fixtures.ts](../../../pwa/e2e/fixtures.ts)); test-specific
  `page.route(...)` overrides supersede defaults, and unhandled `/api/` calls fail closed
  (never `route.continue()`). Mocked E2E success is not live API/database evidence.
- **Local vs. CI API origin:** In [playwright.config.ts](../../../pwa/playwright.config.ts),
  local runs leave `NEXT_PUBLIC_API_BASE_URL=''` (relative `/api/...` or `/backend/api/...`),
  while `isCI` (`task test:e2e:ci`) sets `http://127.0.0.1:5001`. Always match routes with
  `\/(?:backend\/)?api\/...` or `url.pathname` predicates so handlers pass in both modes.

## Shell bootstrap & browser boundaries

The authenticated app shell bootstraps client-side through `GET /api/bootstrap`
([AppShellBootstrap.tsx](../../../pwa/src/components/AppShellBootstrap.tsx)), which
`page.route()` intercepts cleanly. Member identity is cookie-backed (`x-family-member-id`
via `setMemberCookie` in [auth.ts](../../../pwa/e2e/helpers/auth.ts), not
`family-storage` `localStorage`). Any Next.js server-side fetch runs outside
`page.route()`: avoid `goto('/')` in `beforeEach` just to reach a browser context, and
use the suite's isolated server fixture when live backend integration is under test.

### Home (`/home`) Playwright specifics

- `/home` is a `'use client'` route: all API calls originate in the browser and are
  intercepted by `page.route()`. Seed member identity with `setMemberCookie` in
  [auth.ts](../../../pwa/e2e/helpers/auth.ts), never `family-storage` `localStorage` or
  `/onboarding` hops.
- Reach `TonightPivotCard` from a planned meal via `skip-tonight-btn` recovery actions,
  and `CookedSuccessCard` via `cook-mode-btn` → `cooks-mode-step-next` → Done
  (`cooked-btn` is retired).
- `confirm-goto-btn` is always rendered (assert `toBeDisabled()` / `toBeEnabled()`, never
  absence); active Go-To readiness transitions arrive via SSE `recipe_ready`.

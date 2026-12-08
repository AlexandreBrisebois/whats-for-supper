---
name: nextjs-dev
description: Implement WFS Next.js features, components and frontend behavior within an approved scope. Use nextjs-qa for existing test failures, hydration bugs or E2E flakiness.
---

# WFS frontend development

Follow [contract/testing](../../core/contract-testing.md) for test-first vertical
slices and affected-seam acceptance, and the
[execution harness](../../core/execution-harness.md) for final verification.
Start with the affected component, store, API wrapper and existing tests.

## Select the affected seam & framework architecture

WFS runs **Next.js 16.5**, **React 19**, **TypeScript 6**, and **Tailwind v4**.
App routes under `pwa/src/app/(app)/` and `pwa/src/app/hosting/[token]/` are
`'use client'` trees bootstrapped via `GET /api/bootstrap`
([AppShellBootstrap.tsx](../../../pwa/src/components/AppShellBootstrap.tsx)). They talk
to the .NET API through `pwa/src/lib/api/` wrappers over the Kiota SDK
(`pwa/src/lib/api/generated/`), Zustand stores, and SSE
([useScheduleStream.ts](../../../pwa/src/hooks/useScheduleStream.ts)). WFS uses zero
Server Actions (only `/api/health` and `/manifest.json` Route Handlers).

- **API seams:** Inspect the approved operation in `specs/openapi.yaml` and its wrapper
  under `pwa/src/lib/api/`. Load [openapi-expert](../openapi-expert/SKILL.md) when
  changing the contract, client or mocks; UI-only work needs no invented API work.
- **Typed routes & Next.js 16.5 docs:** `typedRoutes: true` in
  [next.config.js](../../../pwa/next.config.js) requires `<Link href>` and
  `router.push(...)` to use [routes.ts](../../../pwa/src/lib/constants/routes.ts)
  (`ROUTES`) or Next `Route`. When changing framework boundaries, follow
  [the PWA's agent rule](../../../pwa/AGENTS.md) and read only the affected guide in
  `pwa/node_modules/next/dist/docs/app/{getting-started,guides,api-reference}/`.
  Keep the `next dev`-managed block in `pwa/AGENTS.md` intact.

## Ratcheted PWA boundaries & modularity

Route `_components/` isolation, `'use client'` server-import bans, and `pwa/e2e/` import bans are enforced by `task agent:boundaries` (see [execution harness](../../core/execution-harness.md)). Keep client boundaries narrow, derive computable values during rendering, perform event-owned updates in event handlers, and run `task agent:modularity -- --paths <planned-files>` + Mode A of [modularity review](../../prompts/modularity-review.md) before touching a large shared file.

## UI, state, and domain invariants

- **Visual & UX changes:** Load [designer](../designer/SKILL.md) and invoke
  `modern-web-guidance` before writing HTML/CSS, client interactions, overlays, or
  EN/FR copy. Honor the SVG design board (`docs/design/visual-language/designs/*.svg`),
  dual-mode `--role-*` semantic tokens ([globals.css](../../../pwa/src/app/globals.css)),
  `min-h-12` (`>= 48×48px`), [visual-contract.test.ts](../../../pwa/src/test/visual-contract.test.ts),
  and loading/empty/error/recovery states.
- **SSE & async state:** Load [SSE and async state](../nextjs-qa/sse-and-async-state.md)
  to preserve arrival-order, incarnation/revision freshness, and real-store tests.
- **Polymorphic supper plans:** Switch exhaustively over `SupperPlan['kind']` (`empty`,
  `meal`, `hosting`, `notCooking`, `mystery`) and read dishes via `planDishes(plan)` in
  `pwa/src/lib/planner/supperPlan.ts` rather than branching on `plan.kind === 'meal'`.
- **Clean deletions & builders:** When removing or renaming a `data-testid`, action
  label, or locale key, grep `pwa/e2e/` and `pwa/src/locales/`, run
  `src/locales/locale-integrity.test.ts` plus `task lint:pwa` (`knip`), delete obsolete
  tests rather than porting dead behavior, and use [builders.ts](../../../pwa/src/testing/builders.ts)
  instead of hand-rolling partial `CalendarContext` or DTO literals.

## Unit & E2E test selection

Use Vitest (`task test:unit -- <test-file>`, relative to `pwa/`) for isolated logic and
synchronous component behavior; retain Playwright (`task test:e2e -- <spec-file>`) for
navigation, browser/network integration, and async Server Component flows.

When writing or updating Playwright specs or mocks, follow
[mocking strategy](../nextjs-qa/mocking-strategy.md) and
[locators and stability](../nextjs-qa/locators-and-stability.md). Whenever adding,
renaming, or removing a `pwa/e2e/*.spec.ts` file, update
[e2e-suites.cjs](../../../scripts/ci/e2e-suites.cjs) (`tonight`, `planning`, `recipes`,
`household`, or `*-live.spec.ts`), or `task test:agent` and CI fail closed.

## Asynchronous component tests

Await observable completion with `findBy` for an appearing element or `waitFor` for
an eventual assertion. Keep actions outside retrying assertion callbacks. React
Testing Library helpers already wrap operations in `act`; use explicit awaited
`act` when driving updates outside those helpers, such as controlled promises or
timers, as the test requires. Diagnose unfinished updates instead of adding blanket
wrappers to every render and interaction.

References for async-test changes: [React act](https://react.dev/reference/react/act)
and [Testing Library async methods](https://testing-library.com/docs/dom-testing-library/api-async/).

# Tasks

## 1. Compact Ingredients Header, `⇄ Original` / `⇄ Planned` Pill & Slim Mobile Hero

**Outcome and scenarios:** Reclaim vertical height in Cook's Mode by slimming the mobile hero banner (~108 px), omitting the supper date and separate passive portion banner row, removing the duplicate `Check & Prep` prep breadcrumb and 2-line subtitle, and showing `Ingredients · N portions` (equal heading size) with a compact `32px` tonal pill (`⇄ Original` ↔ `⇄ Planned` inside a `>= 48px` touch target) beside `Ingredients` and in `cooks-mode-header-controls` on steps only when step text is scaled (`specs/cooking/spec.md`: `Prepare ingredients before starting an unbookmarked recipe`, `Collapse passive cooking notices and style inline errors`, `Switch between planned and original recipe amounts while cooking`).
**Owners and boundaries:** `pwa/src/components/planner/CooksMode.tsx`, `pwa/src/components/planner/cooks-mode/CooksModeHeroHeader.tsx`, `CooksModeContextBanners.tsx`, `CooksModeIngredientsPrep.tsx`, `useCooksModeProjection.ts`, and EN/FR locales (`pwa/src/locales/en/planner.json`, `pwa/src/locales/fr/planner.json`). No backend/API changes.
**Dependencies and prerequisites:** Approved design boards `docs/design/visual-language/designs/cooks-mode-suite.svg` and `docs/design/visual-language/designs/cooks-mode-journeys.svg`.
**Acceptance boundary:** Vitest unit/component tests (`pwa/src/components/planner/CooksMode*.test.tsx`) plus Playwright E2E specs exercising Cook's Mode portions, editing, and visual/a11y reflow (`pwa/e2e/cook-mode-steps.spec.ts`, `pwa/e2e/prepared-supper.spec.ts`, `pwa/e2e/supper-servings-context.spec.ts`).

- [x] 1.1 Update Cook's Mode unit tests (`pwa/src/components/planner/CooksMode.test.tsx` and affected `CooksMode.*.test.tsx`) to assert: (a) slim mobile hero without separate date/portion banner row, (b) single-row `Ingredients · 4 portions` heading without duplicate prep breadcrumb/subtitle, (c) `⇄ Original` (white outline) ↔ `⇄ Planned` (tonal Hearth) pill switching ingredients, scaled steps, and portion count while preserving checkmarks, and (d) pill hidden on unscaled recipes and unscaled steps. Run `npm --prefix pwa run test:unit -- src/components/planner/CooksMode` and observe the expected red failures before implementation.
- [x] 1.2 Implement the compact layout and `⇄ Original` / `⇄ Planned` pill across `CooksModeHeroHeader.tsx`, `CooksModeContextBanners.tsx`, `CooksModeIngredientsPrep.tsx`, `useCooksModeProjection.ts`, `CooksMode.tsx`, and `pwa/src/locales/{en,fr}/planner.json`. Run `npm --prefix pwa run test:unit -- src/components/planner/CooksMode` and confirm all Cook's Mode unit tests pass.
- [x] 1.3 Run `npm --prefix pwa run typecheck`, `npm --prefix pwa run lint`, `task design:check -- docs/design/visual-language/designs/cooks-mode-suite.svg docs/design/visual-language/designs/cooks-mode-journeys.svg`, and affected Playwright E2E tests (`npx --prefix pwa playwright test e2e/cook-mode-steps.spec.ts e2e/supper-servings-context.spec.ts e2e/prepared-supper.spec.ts`), verifying zero regressions and `320px` EN/FR reflow.

## 2. Screen Wake Lock While Cook's Mode Is Open

**Outcome and scenarios:** Keep the device screen awake while Cook's Mode is mounted, re-acquire on `visibilitychange` when visible, release on unmount, and degrade silently when unsupported or refused (`specs/cooking/spec.md`: `Keep the screen awake while Cook's Mode is open`).
**Owners and boundaries:** `pwa/src/components/planner/cooks-mode/useScreenWakeLock.ts` and `pwa/src/components/planner/CooksMode.tsx`.
**Dependencies and prerequisites:** None beyond browser `navigator.wakeLock` feature detection.
**Acceptance boundary:** Vitest unit tests mocking `navigator.wakeLock` and `document.visibilityState` in `pwa/src/components/planner/CooksMode.test.tsx`.

- [x] 2.1 Add unit tests in `pwa/src/components/planner/CooksMode.test.tsx` covering mount acquisition, `visibilitychange` re-acquisition after release, unmount release, unmount-during-pending-request release, and silent degradation when `navigator.wakeLock` is absent or rejects. Run `npm --prefix pwa run test:unit -- src/components/planner/CooksMode.test.tsx` and confirm tests pass against `useScreenWakeLock.ts`.

## 3. Final Integration and Verification

- [x] 3.1 Reconcile scenario acceptance and evidence, review the complete task-owned diff, and run `task verify` with the complete reviewed changed-path set. Report actual statuses and `record_path`.

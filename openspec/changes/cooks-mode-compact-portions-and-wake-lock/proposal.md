# Proposal

## Why

In Cook's Mode on mobile, stacked passive chrome—the tall hero photo, the separate supper date/portion banner row, the repeated `Check & Prep` breadcrumb/heading, and the 2-line instructional subtitle—pushes ingredients off-screen at 5:15 PM. Cooks do not need the supper date while cooking, do need clear portion context with a quick way to inspect original vs. planned amounts, and need the device screen to stay awake so Cook's Mode is genuinely more useful at the stove than reading the recipe detail sheet.

## Outcome and Scope

- **Observable outcome:**
  - Opening Cook's Mode reclaims vertical space by slimming the mobile hero banner (~108 px), removing the supper date and separate portion banner row above content, removing the repeated `Check & Prep` breadcrumb on prep and the 2-line intro subtitle, and showing a single balanced header row: `Ingredients · N portions` (equal heading size) with a compact `32px` tonal pill (`⇄ Original` ↔ `⇄ Planned`, inside a transparent `>= 48px` touch target) whenever amounts are scaled.
  - Tapping `⇄ Original` switches ingredients (and projected steps, if scaled) to original recipe amounts, updates the portion count to the original basis (`Ingredients · M portions`), turns the pill to tonal Hearth `⇄ Planned`, and preserves checked ingredients.
  - On cooking steps, the portion-switch pill appears in `cooks-mode-header-controls` only when step instructions themselves are scaled; otherwise steps remain distraction-free.
  - While Cook's Mode is mounted, the Screen Wake Lock API keeps the screen awake (re-acquiring on `visibilitychange` when visible and releasing on unmount).
- **Exclusions:** No backend/API contract changes, no arbitrary portion calculator in Cook's Mode, and no changes to completion/preparation authority or error-recovery bars.

## What Changes

- Remove the supper date from Cook's Mode context and drop the separate passive date/portion banner row above recipe content (retaining preparation-status badges, unscaled-step notices, and Hearth error/refresh bars only when applicable).
- Slim down the mobile Cook's Mode hero photo height (`pwa/src/components/planner/cooks-mode/CooksModeHeroHeader.tsx`).
- Replace the bulky `Check & Prep` title + 2-line subtitle and desktop prep breadcrumb repeat with a single compact `Ingredients · N portions` heading row + `⇄ Original` / `⇄ Planned` compact `32px` pill inside a `>= 48px` hit target (`pwa/src/components/planner/cooks-mode/CooksModeIngredientsPrep.tsx`, `CooksModeContextBanners.tsx`).
- Expose the `⇄ Original` / `⇄ Planned` pill in `cooks-mode-header-controls` during cooking steps only when `projectedSteps` are scaled.
- Keep the device screen awake while Cook's Mode is open via Screen Wake Lock (`pwa/src/components/planner/cooks-mode/useScreenWakeLock.ts`).
- Sync EN/FR copy (`pwa/src/locales/en/planner.json`, `pwa/src/locales/fr/planner.json`) and unit/E2E tests.
- Approved visual design boards already synced: `docs/design/visual-language/designs/cooks-mode-suite.svg` and `docs/design/visual-language/designs/cooks-mode-journeys.svg`.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `cooking`: Update Cook's Mode header/context layout (slim mobile hero, remove supper date and separate passive portion banner row, remove duplicate `Check & Prep` breadcrumb/subtitle), add the concise `⇄ Original` / `⇄ Planned` amount toggle preserving ingredient checks, and require Screen Wake Lock while Cook's Mode is open.

## Impact

- **PWA components & hooks:** `pwa/src/components/planner/CooksMode.tsx`, `pwa/src/components/planner/cooks-mode/CooksModeHeroHeader.tsx`, `CooksModeContextBanners.tsx`, `CooksModeIngredientsPrep.tsx`, `useCooksModeProjection.ts`, `useScreenWakeLock.ts`.
- **Locales:** `pwa/src/locales/en/planner.json`, `pwa/src/locales/fr/planner.json`.
- **Tests:** `pwa/src/components/planner/CooksMode*.test.tsx`, `pwa/e2e/cook-mode-steps.spec.ts`, `pwa/e2e/prepared-supper.spec.ts`, `pwa/e2e/supper-servings-context.spec.ts`, `pwa/e2e/prepared-correction.ts`.
- **Design boards:** `docs/design/visual-language/designs/cooks-mode-suite.svg`, `docs/design/visual-language/designs/cooks-mode-journeys.svg`.

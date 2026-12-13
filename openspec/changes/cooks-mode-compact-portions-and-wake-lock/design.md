# Design

## Context and Existing Ownership

Refer to `proposal.md` for motivation and scope, and `specs/cooking/spec.md` for normative behavior.

- **Hero & header controls:** `pwa/src/components/planner/cooks-mode/CooksModeHeroHeader.tsx` owns the mobile/desktop hero photo (`grid-rows-[minmax(9.75rem,auto)_auto]`) and `cooks-mode-header-controls` (`Step by step` / `All steps` switcher, `Dishes · N`, and mobile `Edit step`).
- **Progress & context banners:** `pwa/src/components/planner/cooks-mode/CooksModeContextBanners.tsx` owns `CooksModeProgressHeader` (which currently repeats `Check & Prep` on `md:` desktop) and `CooksModeContextBanners` (which currently renders the separate `cooking-context-chip` row above recipe content).
- **Ingredients prep view:** `pwa/src/components/planner/cooks-mode/CooksModeIngredientsPrep.tsx` owns the ingredients heading, ready count, and checkable ingredient list (`gathered` keyed by `${index}:${line.originalText}`).
- **Projection state:** `pwa/src/components/planner/cooks-mode/useCooksModeProjection.ts` owns `projection`, `scaled`, `projectedSteps`, `parsedSteps`, and `ingredients`.
- **Screen Wake Lock:** `pwa/src/components/planner/cooks-mode/useScreenWakeLock.ts` owns the `navigator.wakeLock.request('screen')` lifecycle.
- **Visual contract:** Locked in `docs/design/visual-language/designs/cooks-mode-suite.svg` and `docs/design/visual-language/designs/cooks-mode-journeys.svg` (both passing `task design:check`).

## Decisions and Tradeoffs

1. **Reclaim vertical space above ingredients (slim mobile hero + no separate portion banner row + no duplicate prep breadcrumb/subtitle):**
   - Slim the mobile hero photo from `minmax(9.75rem,auto)` (`min-h-34`) to `minmax(6.75rem,auto)` (`min-h-26`) so the `48px` top action row (`View Original`, `Flag`, `X`) and recipe title fit comfortably while freeing ~48 px on phones.
   - Remove `cooking-context-chip` as a standalone date/portion banner row. Render `CooksModeContextBanners` only when there is an active preparation badge (`PreparationStatus` / `dishPreparedOn`), pending loading status, `needsReview`, `stepsUnscaled` notice, or Hearth error/refresh bar.
   - In `CooksModeProgressHeader`, omit the `Check & Prep` text label while `isPrepStep` is true (keep `currentStep / stepsCount` during cooking steps and `Steps unavailable` when `!hasInstructions`).
   - In `CooksModeIngredientsPrep`, replace the `text-3xl`/`text-5xl` `Check & Prep` heading + 2-line subtitle with a single `Ingredients · N portions` heading row (equal heading font size for both `Ingredients` and `· N portions`), keeping `data-testid="cooking-portion-context"` on the portions span so existing E2E and unit selectors remain coherent (and rendering an `sr-only` fallback span when `displayedServings == null`).
2. **Concise `⇄ Original` / `⇄ Planned` compact pill (instead of a switch or heavy `48px` bordered button):**
   - A switch (`role="switch"`) created ON/OFF ambiguity at 5:15 PM; a full `48px`-tall bordered box unbalanced the heading row.
   - Use a single `<button type="button">` with `min-h-12` transparent touch padding wrapping a `32px`-tall visual pill (`h-8 rounded-full px-3 text-xs font-semibold inline-flex items-center gap-1.5`) with Lucide `ArrowLeftRight` (`14px`):
     - Default (planned amounts): white outline pill (`bg-white border border-hearth-line text-hearth-ink`) labeled `Original` (`D’origine`).
     - Active (original amounts): tonal Hearth pill (`bg-terracotta-50 border border-hearth-line text-hearth-ink font-bold`) labeled `Planned` (`Prévu`), with `· M portions` highlighted in `text-hearth-ink`.
   - Disable the button while `isEditing` is true so an active step edit cannot switch underneath the editor.
   - On cooking steps (`!isPrepStep`), render the same compact pill inside `cooks-mode-header-controls` only when `Boolean(rawProjectedSteps)` is true (i.e. step instructions themselves are scaled).
3. **Screen Wake Lock lifecycle (`useScreenWakeLock`):**
   - Request `navigator.wakeLock.request('screen')` on mount of `CooksMode`.
   - Listen to `document` `visibilitychange` and re-request when `document.visibilityState === 'visible'` and the sentinel is absent or `released`.
   - Guard against unmount races (if unmounted before `request` resolves, release the resolved sentinel immediately) and swallow rejections silently (e.g. low-power mode or unsupported browsers).

## First Observable Slice

- **Entry point:** Opening Cook's Mode (`pwa/src/components/planner/CooksMode.tsx`) for a dated supper scaled from 2 to 4 portions.
- **Affected layers:** PWA UI components (`CooksModeHeroHeader`, `CooksModeContextBanners`, `CooksModeIngredientsPrep`, `CooksMode`), projection/wake-lock hooks (`useCooksModeProjection`, `useScreenWakeLock`), and EN/FR locale files (`pwa/src/locales/{en,fr}/planner.json`).
- **Observable result:** Slimmer mobile hero, no supper date, single-row `Ingredients · 4 portions` + `⇄ Original` pill, tapping switches to `Ingredients · 2 portions` + tonal `⇄ Planned` while keeping checkmarks, and `navigator.wakeLock.request('screen')` is active until unmount.
- **Integration boundary:** Vitest component tests (`CooksMode*.test.tsx`) + Playwright E2E specs (`cook-mode-steps.spec.ts`, `prepared-supper.spec.ts`, `supper-servings-context.spec.ts`, `prepared-correction.ts`).

## User Experience

- **Touch targets & contrast:** The `32px` visual pill sits inside a `min-h-12` (`>= 48px`) button with `focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body` and uses Era 3 Hearth tokens (`border-hearth-line`, `text-hearth-ink`, `bg-terracotta-50`) passing Standard AA and High Contrast AAA.
- **Reflow (`320px` EN/FR):** The `Ingredients · N portions` heading row uses `flex-wrap items-center justify-between gap-x-3 gap-y-1` with `min-w-0` so long French labels (`Ingrédients · 4 portions` + `⇄ D’origine`) wrap cleanly without horizontal overflow.
- **Preserved work:** Toggling between planned and original amounts keeps `gathered` keys (`${index}:${line.originalText}`) identical so checked ingredients never reset; toggling back resets nothing.

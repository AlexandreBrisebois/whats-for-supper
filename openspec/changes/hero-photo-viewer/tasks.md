# Tasks

## 1. Cook's mode phone banner opens the photo viewer

**Outcome and scenarios:** `cooking` "Hero photo opens the viewer", "Hero controls do not open the viewer", "No photo"; `recipe-media` all four requirements.
**Owners and boundaries:** `pwa/src/components/recipes/HeroPhotoViewer.tsx` (new), `pwa/src/components/planner/cooks-mode/CooksModeHeroHeader.tsx`, `CooksModeOverlays.tsx`, `pwa/src/locales/{en,fr}`. No API change.
**Dependencies and prerequisites:** none; reuse `useOverlayBackDismiss` and the body portal.
**Acceptance boundary:** Vitest on real components; Playwright on the stateful mock for the real open, close and focus path.

- [x] 1.1 Replace the two `queryByRole('button', { name: 'Open recipe details' })` assertions in `CooksMode.navigation-and-recovery.test.tsx` and `CooksMode.projection.test.tsx` with tests for "Hero photo opens the viewer", control isolation and "No photo"; run `task test:unit -- src/components/planner/CooksMode.navigation-and-recovery.test.tsx` and observe the new tests fail for the missing viewer.
- [x] 1.2 Add `HeroPhotoViewer` (tap, X, Escape and back close; focus to Close and back to opener; phone full-width, `object-contain`, motion `<= 150ms`) and wire the banner photo button plus cue; add EN/FR `View photo` / `Voir la photo`; run the same command and see 1.1 green, then `task test:unit -- src/components/planner/CooksMode.test.tsx` to confirm no regression.
- [x] 1.3 Add a Playwright scenario to `pwa/e2e/cook-mode-steps.spec.ts` (open, tap closes, step and ingredient checks unchanged) using `data-testid` locators `cooks-mode-photo-open` and `hero-photo-viewer`; run `task test:e2e -- e2e/cook-mode-steps.spec.ts`; add a Standard and High Contrast check via `assertCookbookVisualA11y`.

## 2. Tablet card and sizing

**Outcome and scenarios:** `cooking` "Hero photo opens the viewer" on the tablet card; `recipe-media` "Size the photo viewer to the screen" and "Cue at 320 px".
**Owners and boundaries:** the `!stackedLayout` path of `CooksModeHeroHeader`; viewer sizing in `HeroPhotoViewer`.
**Dependencies and prerequisites:** group 1.
**Acceptance boundary:** component tests with mocked media queries; Playwright at phone and iPad viewports.

- [x] 2.1 Add tests that the tablet card opens the viewer and the photo is capped at 640 CSS px with rounded corners on wide viewports while phone stays full width; run `task test:unit -- src/components/planner/CooksMode.test.tsx` and see them fail.
- [x] 2.2 Implement the tablet cue and cap `min(100vw, 100vh, 640px)`; add `min-w-0` to the title so the cue never overlaps at 320 px EN/FR; rerun 2.1 green; extend the Playwright scenario with an iPad viewport and a 320 px FR check.

## 3. Recipe detail reading hero

**Outcome and scenarios:** `recipe-library` "Reading mode opens", "Editing stays inert", "Neighbouring controls keep working"; `recipe-media` "Hero refreshes while open".
**Owners and boundaries:** `RecipeDetailHeroAndHeader.tsx`, `RecipeDetailOverlays.tsx`, `useRecipeDetailController.ts`; `getVersionedHeroUrl` stays the single `src` source.
**Dependencies and prerequisites:** groups 1 and 2.
**Acceptance boundary:** Vitest; Playwright for detail opened from cook's mode (stacked back behavior).

- [x] 3.1 Add tests for reading-mode open, edit-mode inert (regenerate and camera still work), neighbouring controls, and viewer `src` following a new `heroRevision`; run `task test:unit -- src/components/recipes` and see them fail.
- [x] 3.2 Implement the lower-left cue and tap in reading mode only, add `showHeroPhoto` to the overlays host, pass the same versioned `src`; rerun 3.1 green.
- [x] 3.3 Playwright: open detail from cook's mode, open the viewer, press back twice, confirm the order viewer then detail then cooking; run `task test:e2e -- e2e/cook-mode-steps.spec.ts`.

## 4. Design board, specs and final verification

- [x] 4.1 Author `docs/design/visual-language/designs/hero-photo-viewer-suite.svg` and `hero-photo-viewer-journeys.svg` from the exploration board, run `task design:check -- <svg...>` and `task design:render -- <svg...>`, index both in `docs/design/visual-language-reference.md`; checks pass and the PNG slices match the built UI.
- [x] 4.2 Run `openspec validate hero-photo-viewer --strict` and reconcile specs, design and tests; expect no errors.
- [ ] 4.3 Run `task verify:plan -- <changed paths>` then `task prepare -- <paths>` if required and `task verify -- <complete changed paths>`; report actual statuses and `record_path`; no completion while required acceptance is blocked or missing.

## Workflow follow-up

- Archive the change after review requirements are satisfied.

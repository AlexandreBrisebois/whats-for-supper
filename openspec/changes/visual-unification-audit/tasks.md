# Tasks

## 1. Slice 1A — P0 Touch Targets, Motion, Hero Expand Cue & Expanded Planner Drag Handle (`U1.1`–`U1.4`)

**Outcome and scenarios:** Every audited P0 control reaches `>= 48 × 48 CSS px` (including `Button` `size="sm"`), Cook's Mode hero displays its visible `48 × 48` `Maximize2` expand cue, auth entrances animate in `<= 150ms` with `motion-reduce:animate-none`, and expanded Planner day drawers hide the duplicate day-level drag handle (`visual-design-contract`: `Small shared button preserves 48px touch target`, `Interactive controls meet 48px targets and explicit button semantics`, `Motion, disabled opacity, focus outlines, and loading feedback stay consistent`).
**Owners and boundaries:** `pwa/src/components/ui/button.tsx`, `pwa/src/components/identity/DemoExplanation.tsx`, `pwa/src/components/planner/grocery-list/{GroceryExtraRow,SectionPicker,GroceryExtraComposer}.tsx`, `pwa/src/components/recipes/{RecipeFiltersSheet,OriginalPhotosViewer}.tsx`, `pwa/src/components/profile/PreviewFeaturesSection.tsx`, `pwa/src/components/planner/cooks-mode/CooksModeHeroHeader.tsx`, `pwa/src/app/(auth)/welcome/WelcomeForm.tsx`, `pwa/src/app/(auth)/onboarding/page.tsx`, `pwa/src/app/(app)/planner/_components/PlannerDayDishDrawer.tsx`, and their unit tests.
**Dependencies and prerequisites:** Reconcile `CooksModeHeroHeader.tsx` with active `hero-photo-viewer` change before editing.
**Acceptance boundary:** Vitest component tests, TypeScript check, and PWA lint.

- [ ] 1.1 Red: Add/update unit tests covering `Button` `size="sm"` `min-h-12`, visible `Maximize2` cue in `CooksModeHeroHeader`, `duration-150 motion-reduce:animate-none` on `WelcomeForm`/`onboarding`, and hidden day-level drag handle when `PlannerDayDishDrawer` is expanded; run `task test:unit -- src/components/ui/button.test.tsx src/components/planner/CooksMode.test.tsx` and observe expected failures.
- [ ] 1.2 Green: Update all `U1.1` targets (`min-h-8`/`min-h-11`/`h-11` -> `min-h-12`/`h-12`), add the visible `48×48` `Maximize2` cue in `CooksModeHeroHeader.tsx`, update `WelcomeForm.tsx` and `onboarding/page.tsx` to `duration-150 motion-reduce:animate-none`, and hide the day-level drag handle when `PlannerDayDishDrawer.tsx` is expanded.
- [ ] 1.3 Verify green with `task test:unit -- src/components/ui/button.test.tsx src/components/planner/CooksMode.test.tsx src/components/planner/grocery-list src/components/recipes/RecipeFiltersSheet.test.tsx src/components/profile/PreviewFeaturesSection.test.tsx`, `task typecheck`, and `task lint:pwa`.

## 2. Slice 1B — P0 Role Color, High Contrast Chrome & Plain Household Fallbacks (`U1.5`–`U1.8`)

**Outcome and scenarios:** Non-mutating navigation and Save buttons use Hearth rather than `bg-garden-fill`, `SupperServingsRows` renders opaque `bg-white border-chrome-line` without High Contrast `.glass` leaks, `CooksModeContextBanners` progress fill uses `var(--role-hearth-fill)`, and `SearchIndexSection`/`management.ts` fallbacks match plain household EN copy (`D1` Option A; `visual-design-contract`: `Semantic role colors and High Contrast AAA chrome remain pure`, `Fallback copy and badges use plain household sentence-case language`).
**Owners and boundaries:** `pwa/src/components/profile/DiscoverySettingsSection.tsx`, `pwa/src/components/planner/grocery-list/GroceryExtraRow.tsx`, `pwa/src/components/planner/supper-servings/SupperServingsRows.tsx`, `pwa/src/components/planner/cooks-mode/CooksModeContextBanners.tsx`, `pwa/src/components/profile/SearchIndexSection.tsx`, `pwa/src/components/profile/SearchIndexSection.test.tsx`, `pwa/src/lib/api/management.ts`.
**Dependencies and prerequisites:** Section 1 complete (shares `GroceryExtraRow.tsx`); Decision `D1` Option A.
**Acceptance boundary:** Vitest unit and visual-contract tests plus TypeScript check.

- [ ] 2.1 Red: Update `DiscoverySettingsSection.test.tsx`, `SearchIndexSection.test.tsx`, and `CooksMode.test.tsx` to assert Hearth styling, `var(--role-hearth-fill)`, and plain household fallback strings from `pwa/src/locales/en/recipes.json`; run `task test:unit -- src/components/profile/DiscoverySettingsSection.test.tsx src/components/profile/SearchIndexSection.test.tsx` and observe failures.
- [ ] 2.2 Green: Replace `bg-garden-fill` in `DiscoverySettingsSection.tsx` and `GroceryExtraRow.tsx` (with `bg-hearth-fill text-cream-100` and `outline-ink-body`), replace `.glass border-white/20` in `SupperServingsRows.tsx` with `bg-white border-chrome-line`, switch `CooksModeContextBanners.tsx` progress fill to `var(--role-hearth-fill)` and `border-chrome-line`, and align `SearchIndexSection.tsx` and `management.ts` fallback literals.
- [ ] 2.3 Verify green with `task test:unit -- src/components/profile/DiscoverySettingsSection.test.tsx src/components/profile/SearchIndexSection.test.tsx src/components/planner/CooksMode.test.tsx src/test/visual-contract.test.ts` and `task typecheck`.

## 3. Slices 2A & 2B — P1 High Contrast Surfaces, Raw Alpha Tokens & Control Grammar (`U2.1`–`U2.6`)

**Outcome and scenarios:** Overlays/scrims/headers render opaque in High Contrast AAA, raw alpha palette tokens and hardcoded `#E1AD01` stars are replaced with semantic Era 3 tokens, `NavigationHandoffDock` matches Hearth outlined button chrome with Lucide `ArrowLeft` (`D2` Option B), and disabled opacity (`disabled:opacity-50`), focus outlines (`focus-visible:outline-2 outline-offset-4 outline-ink-body`), reduced-motion guards, `role="status"` loading feedback, `HeroPhotoViewer` error handling, and sibling sheet states/fallbacks are unified (`visual-design-contract`: all added scenarios).
**Owners and boundaries:** Audited Home, Planner, Groceries, Recipes, Capture, Discovery, Hosting, Profile, Common, UI, and Auth components listed in `design.md` under `Slices 2A–2B`.
**Dependencies and prerequisites:** Sections 1 and 2 complete; Decision `D2` Option B.
**Acceptance boundary:** Vitest visual-contract/token/component suites, TypeScript/lint checks, and Playwright `assertCookbookVisualA11y` in Standard (`'aa'`) and High Contrast (`'aaa'`) modes.

- [ ] 3.1 Update High Contrast opaque chrome/scrims (`U2.1`) across `CooksModeHeroHeader`, `HeroPhotoViewer`, `RecipeDetailHeroAndHeader`, `RecipeHeroEditControls`, `ActionGearMenu`, `HostingFullScreenShell`, `FamilyNudgeDialog`, Hosting dialogs, `AisleOrderSheet`, `PlanningDayChooser`, `AddOrReplaceSheet`, `GroceryList`, and `GroceryListHeader`.
- [ ] 3.2 Replace raw alpha surfaces/borders (`U2.2`) and hardcoded `#E1AD01` / cold empty-photo fallbacks (`U2.4`) across Home, Groceries, Recipes, Planner, Capture, Hosting, Discovery, `SuccessCard`, and `SettingsPageContent`.
- [ ] 3.3 Unify `NavigationHandoffDock` return button (`D2` Option B), `disabled:opacity-50`, `focus-visible:outline-2 outline-offset-4 outline-ink-body`, `motion-reduce:` guards, `role="status"` auth loading, `HeroPhotoViewer` non-silent error handling, `SavedNonCookingPlanCard` `custom` note copy, `NonCookingDaySheet` selected border, `CapturePaceSection` switch/pill parity, and Settings/Capture/Auth fallback mismatches (`U2.3`, `U2.5`, `U2.6`).
- [ ] 3.4 Verify green with `task test:unit -- src/test/visual-contract.test.ts src/test/tokens.test.ts src/components/home src/components/planner src/components/recipes src/components/hosting src/components/discovery src/components/capture src/components/profile`, `task typecheck`, `task lint:pwa`, and isolated Playwright AA/AAA visual checks (`WFS_PWA_PORT=3124 WFS_ISOLATED_RUNNER=1 task test:e2e -- ...`).

## 4. Slice 3A — P2 Hygiene, Sentence Casing & Micro-Consistency (`U3.1`–`U3.4`)

**Outcome and scenarios:** Non-submit interactive buttons declare `type="button"`, remaining ALL-CAPS badges/pills/headings use sentence case, `RecipeStackCard` swipe indicator testids match their labels, and icon/radius/EN-FR copy micro-drift is resolved (`visual-design-contract`: `Interactive controls meet 48px targets and explicit button semantics`, `Fallback copy and badges use plain household sentence-case language`).
**Owners and boundaries:** `TonightMenuCard`, `SavedNonCookingPlanCard`, `TonightPivotCard`, `PlannerDayMealBody`, `CooksModeHeroHeader`, `RecipeDetailHeroAndHeader`, `RecipeFiltersSheet`, `OriginalPhotosViewer`, `RecipesToolbarAndSearch`, `RecipeStackCard`, `RecipeDetailToolbar`, `discovery/page.tsx`, `HostingVoteCard`, `DiscoveryCard`, `PassThePhone`, `NavigationHandoffDock`, `TonightSecondaryDishes`, `TonightMenuIngredientsSection`, `EndCard`, `ActionGearMenu`, `onboarding/page.tsx`, `invite/page.tsx`, `GroceryRecipeRow`, `CaptureActivityBar`, and `pwa/src/locales/{en,fr}/{common,planner,home}.json`.
**Dependencies and prerequisites:** Section 3 complete.
**Acceptance boundary:** Vitest locale-integrity and component suites plus TypeScript check.

- [ ] 4.1 Add explicit `type="button"` (`U3.1`) and convert remaining ALL-CAPS pills/badges/headings (`U3.2`) to sentence case across the listed components and `pwa/src/locales/{en,fr}/common.json`.
- [ ] 4.2 Fix swapped `RecipeStackCard` swipe testids, align `Share2` icon size (`18`) and Discovery/Hosting/Tonight card/modal micro-drift (`U3.3`), and apply the copy/link/contrast/wrap fixes in `EndCard`, `ActionGearMenu`, `planner.json`, `home.json`, `onboarding/page.tsx`, `invite/page.tsx`, `GroceryRecipeRow`, and `CaptureActivityBar` (`U3.4`).
- [ ] 4.3 Verify green with `task test:unit -- src/locales/locale-integrity.test.ts src/components/recipes src/components/home src/components/planner src/components/discovery src/components/hosting` and `task typecheck`.

## 5. Final Integration and Verification

- [ ] 5.1 Reconcile scenario acceptance and visual-contract ratchet checks, review the complete task-owned diff, run `task prepare` and `task verify` with the full reviewed changed-path set, and report actual statuses and `record_path`.

## Workflow follow-up

- After implementation and `task verify` pass, sync and archive `visual-unification-audit` with user approval and archive/remove `docs/design/plans/visual-unification-audit-plan.md`.

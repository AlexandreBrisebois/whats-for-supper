# Design

## Context and Existing Ownership

See `proposal.md` for motivation, resolved decisions (`D1`–`D2`), and exclusions. All work is confined to the PWA (`pwa/src/` and `pwa/e2e/`) with zero backend or OpenAPI changes. The visual contract is owned by `openspec/specs/visual-design-contract/spec.md`, enforced by `pwa/src/test/visual-contract.test.ts`, `pwa/src/test/tokens.test.ts`, `pwa/src/locales/locale-integrity.test.ts`, and Playwright's `assertCookbookVisualA11y` helper.

### Observed Gaps by Slice

- **Slice 1A (`U1.1`–`U1.4`, P0):**
  - `< 48px` targets (`min-h-8`/`min-h-11`/`h-11 w-11`): `pwa/src/components/ui/button.tsx` (`sm`), `pwa/src/components/identity/DemoExplanation.tsx`, `pwa/src/components/planner/grocery-list/{GroceryExtraRow,SectionPicker,GroceryExtraComposer}.tsx`, `pwa/src/components/recipes/{RecipeFiltersSheet,OriginalPhotosViewer}.tsx`, `pwa/src/components/profile/PreviewFeaturesSection.tsx`.
  - Missing visible `48×48` `Maximize2` expand cue in `pwa/src/components/planner/cooks-mode/CooksModeHeroHeader.tsx` (matching `RecipeDetailHeroAndHeader.tsx` and coordinating with active change `hero-photo-viewer`).
  - `duration-700` without `motion-reduce:` in `pwa/src/app/(auth)/welcome/WelcomeForm.tsx` and `pwa/src/app/(auth)/onboarding/page.tsx`.
  - Duplicate day-level `PlannerDragHandle` while `pwa/src/app/(app)/planner/_components/PlannerDayDishDrawer.tsx` is expanded.
- **Slice 1B (`U1.5`–`U1.8`, P0):**
  - Role-color violations: `bg-garden-fill` on navigation `<Link>` in `pwa/src/components/profile/DiscoverySettingsSection.tsx` and on `Save` in `pwa/src/components/planner/grocery-list/GroceryExtraRow.tsx`.
  - `.glass border-white/20` translucent leak in `pwa/src/components/planner/supper-servings/SupperServingsRows.tsx`.
  - Raw `var(--color-terracotta)` progress fill and `border-charcoal/10` in `pwa/src/components/planner/cooks-mode/CooksModeContextBanners.tsx`.
  - Legacy jargon inline fallbacks in `pwa/src/components/profile/SearchIndexSection.tsx`, `SearchIndexSection.test.tsx`, and `pwa/src/lib/api/management.ts` (align with `pwa/src/locales/en/recipes.json`).
- **Slices 2A–2B (`U2.1`–`U2.6`, P1):**
  - High Contrast opaque overlays/headers/scrims: `CooksModeHeroHeader.tsx`, `HeroPhotoViewer.tsx`, `RecipeDetailHeroAndHeader.tsx`, `RecipeHeroEditControls.tsx`, `ActionGearMenu.tsx`, `HostingFullScreenShell.tsx`, `FamilyNudgeDialog.tsx`, `HostingPassThePhone.tsx`, `HostingGuestInviteDialog.tsx`, `HostingChooseWinnerDialog.tsx`, `HostingCancelConfirmDialog.tsx`, `AisleOrderSheet.tsx`, `PlanningDayChooser.tsx`, `AddOrReplaceSheet.tsx`, `GroceryList.tsx`, `GroceryListHeader.tsx`.
  - Raw alpha surfaces/borders (`border-white`, `border-charcoal/*`, `bg-charcoal/5`, `bg-sage/10`, `bg-terracotta/15`) across Home (`TonightMenuCard`, `HomeCookedStatusSection`, `SkipRecoveryConflictView`), Groceries (`GroceryAisleSection`, `SectionPicker`), Recipes (`RecipesToolbarAndSearch`, `RecipesListView`, `RecipeAiUpgradeActions`, `RecipeDetailToolbar`, `RecipePlanningActionsDock`, `RecipeStackCard`), Planner (`PlannerHeader`, `PlannerDayCard`, `PlannerDayMealBody`, `PlannerDayDishDrawer`), Capture (`ManualCaptureWorkspace`, `MultiBundleImportReview`, `PhotoCaptureSection`, `BundleImportReview`, `PdfCapturePanel`), UI (`SuccessCard`), and Profile (`SettingsPageContent`).
  - Control grammar & copy: `NavigationHandoffDock.tsx` (Hearth outlined button + Lucide `ArrowLeft`, `opacity-50`), hardcoded `fill="#E1AD01"` stars (`discovery/page.tsx`, `HostingPassThePhone.tsx`), `HostingMenuRevealCard.tsx` warm cream empty placeholder, `HostingSetupSheet.tsx` + sibling Hosting sheets (`text-cream-100`, `focus-visible:outline-ink-body`), `SavedNonCookingPlanCard.tsx` `custom` note copy, `NonCookingDaySheet.tsx` selected border, `CapturePaceSection.tsx` switch/pill parity, Settings sections (`AiReadingSettingsSection`, `FailedCapturesSection`, `QuickVotesSettingsSection`, `PassThePhoneSettingsSection`, `DiscoverySettingsSection`), `UnlistedMealIngredientsNotice.tsx`, `RecipeSourcesRegion.tsx`, `CaptureActivityBar.tsx`, `CaptureActivitySheet.tsx`, and Auth (`WelcomeForm`, `onboarding`, `invite`, `FamilySelector`, `FamilyMemberList`).
- **Slice 3A (`U3.1`–`U3.4`, P2):**
  - Explicit `type="button"` (`TonightMenuCard`, `SavedNonCookingPlanCard`, `TonightPivotCard`, `PlannerDayMealBody`, `CooksModeHeroHeader` mobile close).
  - Sentence-case pills/headings (`common.json` `common.readyIn`, `TonightMenuCard`, `RecipeDetailHeroAndHeader`, `RecipeFiltersSheet`, `OriginalPhotosViewer`, `RecipesToolbarAndSearch`).
  - Micro-consistency: `RecipeStackCard.tsx` swapped `stack-swipe-next/back-indicator` testids, `RecipeDetailToolbar.tsx` `Share2` `size={18}`, Discovery vs. Hosting vote button/card sizing, `PassThePhone` vs. `NavigationHandoffDock` radius, `TonightSecondaryDishes` vs. `TonightMenuIngredientsSection`, and copy/link polish (`EndCard`, `ActionGearMenu` `"Reindex"` fallback, `planner.json`, `home.json` ellipsis, `onboarding` casing, `invite` `<Link>`, `GroceryRecipeRow` checked contrast, `CaptureActivityBar` 320px FR wrap).

## Decisions and Tradeoffs

- **D1 (`SearchIndexSection` — Option A):** Align inline `t()` fallback literals with `locales/en/recipes.json` and keep the button hidden when `actionableCount === 0`, avoiding an unnecessary maintenance trigger when search is healthy.
- **D2 (Pass-the-Phone dock — Option B):** Keep guest `HostingPassThePhone.tsx` docked at the top to prevent mobile Safari bottom-bar viewport shifts on `/hosting/[token]`, while unifying both household and guest return buttons onto the same Hearth outlined + Lucide `ArrowLeft` visual grammar.
- **Modularity & hotspots:** All edits are in-place class/token/markup/copy refinements; no new components, abstractions, or dependencies are introduced.

## First Observable Slice

**Slice 1A (`U1.1`–`U1.4`)** delivers the highest-priority P0 ergonomic and spec-parity fixes (`>= 48px` shared `Button` `sm` and audited controls, visible Cook's Mode `Maximize2` cue, `<= 150ms` reduced-motion auth entrance, and single-grabber expanded Planner drawer), verified immediately with Vitest (`button.test.tsx`, `CooksMode.test.tsx`, `grocery-list`, `RecipeFiltersSheet.test.tsx`, `PreviewFeaturesSection.test.tsx`), `task typecheck`, and `task lint:pwa`.

## User Experience

- **Standard AA & High Contrast AAA:** Every touched surface must preserve `>= 4.5:1` (Standard) and `>= 7.0:1` (High Contrast) contrast, crisp opaque chrome in High Contrast mode, and `>= 48 × 48 CSS px` touch targets.
- **Keyboard, Focus & Reduced Motion:** All interactive controls use `focus-visible:outline-2 outline-offset-4 outline-ink-body`, `disabled:opacity-50`, and `motion-reduce:animate-none` / `motion-reduce:transition-none`.
- **Reflow & Localization:** Audited views must reflow cleanly at `320 CSS px` width and `200%` text scaling in both EN and FR without horizontal overflow.

## Risks and Deferrable Questions

- **Coordination with `hero-photo-viewer`:** `openspec/changes/hero-photo-viewer` is currently at 10/11 tasks (awaiting final verification/archive) and touches `CooksModeHeroHeader.tsx` and `HeroPhotoViewer.tsx`. Verify whether `hero-photo-viewer` has already landed or archive it first so `U1.2` and `U2.1` edits to those two files do not collide.

# Visual Unification Audit Plan ("1 App Feel")

> **Grounded in:** [North Star](../creative-direction-north-star.md), [Visual Language Reference](../visual-language-reference.md), [Everyday Household lens](../../../.agents/prompts/busy-review.md), and [Review Panelists](../../../.agents/prompts/review-panelists.md).

Captured during the **WFS Design System Migration** (Waves 0–2) by auditing live `pwa/src/` components and `pwa/src/locales/{en,fr}/*.json` against the Era 3 visual language rubric. **No `pwa/src/` edits were made during the migration.**

---

## Executive Decision Guide (How to Read & Action This Plan)

- **`P0 Must-Have`:** Fixes `< 48px` touch targets, spec-vs-code missing affordances, banned jargon still rendered in JSX/fallbacks, role-color violations (green non-mutating buttons), un-themed translucent chrome breaking High Contrast AAA, and slow/un-guarded motion.
- **`P1 Should-Have`:** Fixes inconsistent High Contrast AAA surfaces/borders/scrims, raw alpha palette tokens (`bg-charcoal/5`, `bg-sage/10`, `bg-terracotta/15`), disabled-opacity drift (`0.40`/`0.60`/`0.75` vs. `0.50`), focus-offset drift, and mismatched fallback copy.
- **`P2 Nice-to-Have`:** Fixes missing `type="button"`, minor icon/radius alignment, ALL-CAPS pills, and doc/locale polish.
- **`Hold / Defer`:** Live structural shifts that are intentional product changes and only need board/spec sync (`Settings` now ships 9 sections including `AiReadingSettingsSection`; `ContrastSelection` migrated to a `role="switch"` pill).

### How to Kick Off Any Slice

- **Bounded fix:** Point an agent at the slice's `Kickoff Prompt` (keeps `specs/` and `openspec/` untouched).
- **UX reshape:** Author/update Markdown + Mermaid `*-journeys.md` (and for major screen reshapes, a temporary self-contained `*-suite.html` prototype tagged `Planned / Unshipped`), verify with `task design:check`, then promote via `/openspec-propose`.
- **Contract change:** Run `/openspec-propose` + update `specs/openapi.yaml` + regenerate client before code edits.

---

## Open Decisions (Options + Panel & North Star Recommendations)

### Decision 1 · `D1` `SearchIndexSection` Rebuild Trigger & Copy Parity

- **The Decision:** `SearchIndexSection.tsx` keeps legacy English fallback literals (and hides its action button when `actionableCount === 0`), whereas `locales/en/recipes.json` holds the plain household wording.
- **Propositions:**
  - **Option A — Align fallbacks & keep simple action:** Replace stale inline `t()` fallback literals + `SearchIndexSection.test.tsx:42` with the plain-language strings from `locales/en/recipes.json:344-360` and keep the action hidden when nothing needs attention.
  - **Option B — Add "Rebuild full index" confirm UI:** Restore the secondary manual full-rebuild control with inline `Cancel / Rebuild all` confirmation.
- **Strong Recommendation — Option A:** Keeps the surface calm and jargon-free (Adaptive AI Tiers `D8`) without inviting household members to press a maintenance button when search is healthy.

### Decision 2 · `D2` Pass-the-Phone Dock Placement (Household vs. Guest)

- **The Decision:** Household `NavigationHandoffDock.tsx` docks `fixed bottom-0` inside `.glass-nav`, whereas guest `HostingPassThePhone.tsx` docks at the top with solid `bg-white border-b border-chrome-line`.
- **Propositions:**
  - **Option A — Unify bottom placement with shared dock chrome:** Anchor both borrowed-turn docks at the bottom with Hearth outlined `Back to <Name>` + Lucide `ArrowLeft`.
  - **Option B — Keep top guest dock, unify button chrome only:** Leave guest dock at top (so mobile Safari bars do not compete) and unify the button variant across both flows.
- **Strong Recommendation — Option B:** Avoids risking bottom-bar viewport shifts on scoped `/hosting/[token]` mobile guests while still delivering identical visual button grammar.

---

## Prioritized Roadmap Summary

- [ ] **Slice 1A · P0 Touch Targets, Motion & Spec-Blocking Cue** — Fix all `min-h-11`/`min-h-8` controls (`44px`/`32px` → `48px`), add missing visible Cook's Mode hero expand cue, fix `WelcomeForm`/`onboarding` `duration-700` motion-reduce gap, and remove expanded `PlannerDayDishDrawer` duplicate drag handle.
- [ ] **Slice 1B · P0 Role Color, High Contrast Chrome & Jargon Cleanup** — Fix `DiscoverySettingsSection` green nav link, `GroceryExtraRow` green Save, `SupperServingsRows` `.glass` High Contrast leak, `CooksModeContextBanners` raw `--color-terracotta`, and `SearchIndexSection`/`management.ts` legacy jargon fallbacks.
- [ ] **Slice 2A · P1 High Contrast Surfaces, Borders & Scrims** — Replace raw alpha chrome (`bg-charcoal/5`, `bg-sage/10`, `bg-terracotta/15`, `border-white`, `border-charcoal/10`, `backdrop-blur-*` without HC override) across Home, Planner, Groceries, Recipes, Discovery, Hosting, and Auth.
- [ ] **Slice 2B · P1 Focus, Disabled Opacity, Motion & Copy Alignment** — Standardize `disabled:opacity-50`, `focus-visible:outline-2 outline-offset-4 outline-ink-body`, `motion-reduce:animate-none` / `transition-none`, and mismatched English `t()` fallbacks.
- [ ] **Slice 3A · P2 Hygiene, Casing & Micro-Consistency** — Add missing `type="button"`, unify sentence case (`common.readyIn`, meal-type pills, `EndCard`), align `Share2` icon size, `RecipeStackCard` swapped testids, and modal button radii.

---

## Wave-by-Wave Evaluation Matrix

### Wave 1 — P0 Must-Have

| ID         | Area & Finding                                                                                                                                                | Household Litmus (`busy-review`)                               | Panelists Signal (`review-panelists`)                              | North Star Fit & Priority                       |
| :--------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------ | :------------------------------------------------------------- | :----------------------------------------------------------------- | :---------------------------------------------- |
| **`U1.1`** | `< 48px` controls (`button.tsx`, `DemoExplanation`, `GroceryExtra*`, `SectionPicker`, `RecipeFiltersSheet`, `PreviewFeaturesSection`, `OriginalPhotosViewer`) | Caution: cramped 32–44px tap targets on wet/busy kitchen hands | Grandparents + Busy Review: fails WCAG 2.2 / WFS 48px target floor | **`P0 Must-Have`** _(Touch ergonomics)_         |
| **`U1.2`** | Missing visible `48×48` expand cue in `CooksModeHeroHeader.tsx:75-92`                                                                                         | Caution: users don't know Cook's Mode photo is tappable        | Son + Grandparents: hidden gesture breaks discoverability          | **`P0 Must-Have`** _(OpenSpec parity)_          |
| **`U1.3`** | `duration-700` without `motion-reduce:` on `WelcomeForm.tsx:58` & `onboarding/page.tsx:40`                                                                    | Caution: sluggish cold-start & motion-sensitivity issue        | Grandparents + A11y: violates `<= 150ms` & reduced motion          | **`P0 Must-Have`** _(Perceived speed & a11y)_   |
| **`U1.4`** | Duplicate day-level `PlannerDragHandle` when `PlannerDayDishDrawer.tsx:246` is expanded                                                                       | Caution: two competing drag grabbers on one expanded card      | Busy Review + Mom: drag ambiguity while reordering dishes          | **`P0 Must-Have`** _(Single clear affordance)_  |
| **`U1.5`** | Role-color violations (`DiscoverySettingsSection.tsx:136` green `<Link>`, `GroceryExtraRow.tsx:80` green Save)                                                | Caution: green means status/preference, not navigation/save    | UX Researcher: weakens Hearth primary-action scanning              | **`P0 Must-Have`** _(Role discipline)_          |
| **`U1.6`** | `SupperServingsRows.tsx:332` `.glass` translucent row not cleared in High Contrast AAA                                                                        | Caution: washed-out rows in High Contrast mode                 | Grandparents: AAA chrome contrast risk                             | **`P0 Must-Have`** _(High Contrast AAA)_        |
| **`U1.7`** | `CooksModeContextBanners.tsx:57` raw `var(--color-terracotta)` progress fill                                                                                  | Caution: progress bar fails to deepen in High Contrast AAA     | UX Researcher: bypasses `--role-hearth-fill`                       | **`P0 Must-Have`** _(Dual-mode tokens)_         |
| **`U1.8`** | Legacy jargon in `SearchIndexSection.tsx`, `SearchIndexSection.test.tsx:42`, `management.ts:63`                                                               | Caution: technical copy leaks into fallback/test paths         | Grandparents + Cold-Start: Adaptive AI Tiers `D8`                  | **`P0 Must-Have`** _(Plain household language)_ |

### Wave 2 — P1 Should-Have

| ID         | Area & Finding                                                                                                                                                                                                                                                                               | Household Litmus (`busy-review`)                               | Panelists Signal (`review-panelists`)                | North Star Fit & Priority                     |
| :--------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------- | :--------------------------------------------------- | :-------------------------------------------- |
| **`U2.1`** | Translucent overlays/headers/scrims lacking HC opaque override (`CooksModeHeroHeader`, `HeroPhotoViewer`, `RecipeDetailHeroAndHeader`, `RecipeHeroEditControls`, `ActionGearMenu`, `HostingFullScreenShell`, `FamilyNudgeDialog`, Hosting dialogs, `RecipesToolbarAndSearch`, `GroceryList`) | Caution: inconsistent frosted chrome across routes             | Grandparents: AAA clarity & crisp borders            | **`P1 Should-Have`** _(1 app surface ladder)_ |
| **`U2.2`** | Raw alpha tint/border utilities (`border-white`, `border-charcoal/*`, `bg-charcoal/5`, `bg-sage/10`, `bg-terracotta/15`) across Home, Planner, Groceries, Recipes                                                                                                                            | Caution: subtle visual drift between sibling cards             | UX Researcher: should use semantic `--role-*` tokens | **`P1 Should-Have`** _(Token purity)_         |
| **`U2.3`** | `NavigationHandoffDock.tsx:107` muted literal `←` return control; `disabled:opacity-{40,45,60,70,75}` drift                                                                                                                                                                                  | Caution: primary return looks secondary/disabled               | Son + Busy Review: consistent available affordances  | **`P1 Should-Have`** _(Control grammar)_      |
| **`U2.4`** | Hardcoded `fill="#E1AD01"` stars (`discovery/page.tsx:111`, `HostingPassThePhone.tsx:791`) & `bg-charcoal/5` empty photo fallbacks                                                                                                                                                           | Caution: cold gray slabs instead of warm cream placeholders    | Daughter + UX Researcher: Family Cookbook warmth     | **`P1 Should-Have`** _(Shared warmth)_        |
| **`U2.5`** | Missing `role="status"` on auth loading text, silent `HeroPhotoViewer` `onError={onClose}`, missing `focus-visible` outlines, missing `motion-reduce:animate-none`, mismatched `t()` fallbacks                                                                                               | Caution: quiet gaps under screen readers or flaky networks     | Tester + A11y: deterministic feedback & focus        | **`P1 Should-Have`** _(Trust & recovery)_     |
| **`U2.6`** | `CapturePaceSection.tsx:90-126` switch vs. `Fast`/`No rush` pills; `SavedNonCookingPlanCard.tsx:66-75` `custom` note copy fallthrough; `NonCookingDaySheet.tsx:148` selected border                                                                                                          | Caution: slight behavioral/copy mismatch across sibling sheets | Mom + Busy Review: honest state labels               | **`P1 Should-Have`** _(Copy & state honesty)_ |

### Wave 3 — P2 Nice-to-Have

| ID         | Area & Finding                                                                                                                                                                  | Household Litmus (`busy-review`) | Panelists Signal (`review-panelists`)  | North Star Fit & Priority                        |
| :--------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :------------------------------- | :------------------------------------- | :----------------------------------------------- |
| **`U3.1`** | Missing `type="button"` on interactive buttons (Home cards, `PlannerDayMealBody`, `CooksModeHeroHeader` mobile close)                                                           | Pass (low risk outside forms)    | Developer: explicit HTML semantics     | **`P2 Nice-to-Have`** _(Hygiene)_                |
| **`U3.2`** | ALL-CAPS badges/pills (`common.readyIn`, `RecipeDetailHeroAndHeader:286`, `RecipeFiltersSheet`, `OriginalPhotosViewer:291`, `RecipesToolbarAndSearch`)                          | Pass (readable, slightly shouty) | UX Researcher: sentence case standard  | **`P2 Nice-to-Have`** _(Typography consistency)_ |
| **`U3.3`** | `RecipeStackCard.tsx:292-305` swapped testid vs. label; `Share2` `size={14}` icon; Discovery `✕`/`♥` `80px` vs. Hosting Lucide `68px`; `rounded-[2.5rem]` vs. `rounded-2xl`     | Pass                             | Tester + UX Researcher: cohesive craft | **`P2 Nice-to-Have`** _(Component polish)_       |
| **`U3.4`** | `EndCard.tsx:124` `"Add New Recipe"`, `planner.json:37` `"Dishes for {{day}}"`, `home.json` ASCII `...`, `onboarding/page.tsx:49` casing, `ActionGearMenu` `"Reindex"` fallback | Pass                             | UX Researcher: EN/FR copy discipline   | **`P2 Nice-to-Have`** _(Copy polish)_            |

---

## Ready-to-Execute Brief: Slice 1A — P0 Touch Targets, Motion & Hero Expand Cue

> **Why this matters (Human context):** Brings every interactive control on mobile to `>= 48×48px`, closes the active `hero-photo-viewer` OpenSpec gap in Cook's Mode, removes the sluggish `700ms` auth entrance without reduced-motion guard, and stops expanded Planner day cards from rendering two competing drag grabbers.

### Scope

1. **`U1.1` · `48×48px` Touch Targets**
   - **Owners:**
     - `pwa/src/components/ui/button.tsx:16` (`sm` `min-h-11` → `min-h-12`)
     - `pwa/src/components/identity/DemoExplanation.tsx:43,47,101,134` (`min-h-8`/`min-h-11` → `min-h-12`)
     - `pwa/src/components/planner/grocery-list/GroceryExtraRow.tsx:74,79,88,113,144,173` (`min-h-11`/`h-11 w-11` → `min-h-12`/`h-12 w-12`)
     - `pwa/src/components/planner/grocery-list/SectionPicker.tsx:108` (`min-h-11` → `min-h-12`)
     - `pwa/src/components/planner/grocery-list/GroceryExtraComposer.tsx:66` (`min-h-11` → `min-h-12`)
     - `pwa/src/components/recipes/RecipeFiltersSheet.tsx:135,154,233,245,313,353,360,437,445` (`min-h-11`/`h-11 w-11` → `min-h-12`/`h-12 w-12`)
     - `pwa/src/components/profile/PreviewFeaturesSection.tsx:35,127,139` (`min-h-11`/`h-11 w-11` → `min-h-12`/`h-12 w-12`)
     - `pwa/src/components/recipes/OriginalPhotosViewer.tsx:341` (`h-11 min-w-11` → `h-12 min-w-12`)
2. **`U1.2` · Visible Cook's Mode Hero Expand Cue**
   - **Owner:** `pwa/src/components/planner/cooks-mode/CooksModeHeroHeader.tsx:75-94,175,245`
   - **Current:** `HeroPhotoOpenButton` is an invisible full-bleed button with no visible `48×48` `Maximize2` cue despite `pr-14` reserved at lines `209,320`.
   - **Target:** Render the visible `48×48` bottom-right `Maximize2` expand cue matching `RecipeDetailHeroAndHeader.tsx:120-125` and `openspec/changes/hero-photo-viewer/design.md`.
3. **`U1.3` · Auth Entrance Motion Guard**
   - **Owners:** `pwa/src/app/(auth)/welcome/WelcomeForm.tsx:58`, `pwa/src/app/(auth)/onboarding/page.tsx:40`
   - **Current:** `duration-700` without `motion-reduce:`.
   - **Target:** `duration-150 motion-reduce:animate-none`.
4. **`U1.4` · Expanded Planner Drag Handle**
   - **Owner:** `pwa/src/app/(app)/planner/_components/PlannerDayDishDrawer.tsx:246`
   - **Current:** Renders day-level `PlannerDragHandle` while expanded.
   - **Target:** Hide day-level drag handle when expanded (one grabber mode at a time).

### Verification Commands for Slice 1A

```bash
task test:unit -- src/components/ui/button.test.tsx src/components/planner/CooksMode.test.tsx src/components/planner/grocery-list src/components/recipes/RecipeFiltersSheet.test.tsx src/components/profile/PreviewFeaturesSection.test.tsx
task typecheck
task lint:pwa
```

### Kickoff Prompt

```text
Execute Slice 1A (U1.1-U1.4) from docs/design/plans/visual-unification-audit-plan.md using TDD. Fix all listed 44px/32px touch targets to >= 48px, add the visible 48x48 Maximize2 cue in CooksModeHeroHeader.tsx, tighten WelcomeForm/onboarding entrance to duration-150 motion-reduce:animate-none, and hide the day-level drag handle while PlannerDayDishDrawer is expanded. Run the slice verification commands and mark Slice 1A [x] in docs/design/plans/visual-unification-audit-plan.md with the verification summary.
```

---

## Ready-to-Execute Brief: Slice 1B — P0 Role Color, High Contrast Chrome & Jargon Cleanup

> **Why this matters (Human context):** Enforces Hearth/Garden semantic honesty so green never masquerades as a navigation or save button, prevents translucent `.glass` rows from washing out in High Contrast AAA, ensures Cook's Mode progress deepens in High Contrast, and clears legacy jargon fallbacks.

### Scope

1. **`U1.5` · Role-Color Discipline**
   - `pwa/src/components/profile/DiscoverySettingsSection.tsx:136`: change non-mutating `<Link>` from `bg-garden-fill` to Hearth primary/secondary.
   - `pwa/src/components/planner/grocery-list/GroceryExtraRow.tsx:80`: change `Save` button from `bg-garden-fill` to `bg-hearth-fill text-cream-100` and focus ring to `outline-ink-body`.
2. **`U1.6` · High Contrast `.glass` Leak**
   - `pwa/src/components/planner/supper-servings/SupperServingsRows.tsx:332`: replace `.glass border-white/20` on non-past rows with opaque `bg-white border-chrome-line`.
3. **`U1.7` · Dual-Mode Progress Fill**
   - `pwa/src/components/planner/cooks-mode/CooksModeContextBanners.tsx:57`: replace `var(--color-terracotta)` with `var(--role-hearth-fill)` and `border-charcoal/10` (line `157`) with `border-chrome-line`.
4. **`U1.8` · Plain Household Fallbacks (`D1` Option A)**
   - `pwa/src/components/profile/SearchIndexSection.tsx:127-286`, `pwa/src/components/profile/SearchIndexSection.test.tsx:42`, `pwa/src/lib/api/management.ts:63`: align all inline `t()` fallback literals and tests with `pwa/src/locales/en/recipes.json:344-360`.

### Verification Commands for Slice 1B

```bash
task test:unit -- src/components/profile/DiscoverySettingsSection.test.tsx src/components/profile/SearchIndexSection.test.tsx src/components/planner/CooksMode.test.tsx src/test/visual-contract.test.ts
task typecheck
```

### Kickoff Prompt

```text
Execute Slice 1B (U1.5-U1.8) from docs/design/plans/visual-unification-audit-plan.md using TDD (Decision D1 Option A). Fix role-color violations in DiscoverySettingsSection and GroceryExtraRow, replace translucent .glass in SupperServingsRows with opaque bg-white border-chrome-line, switch CooksModeContextBanners progress fill to var(--role-hearth-fill), and align SearchIndexSection/management.ts fallback strings with locales/en/recipes.json. Run the slice verification commands and mark Slice 1B [x] in docs/design/plans/visual-unification-audit-plan.md.
```

---

## Ready-to-Execute Brief: Slice 2A & 2B — P1 High Contrast Chrome, Raw Alpha Tokens & Control Grammar

> **Why this matters (Human context):** Makes every surface, overlay scrim, border, empty-photo slot, disabled button, and focus ring feel cut from the same Era 3 cloth across both Standard AA and High Contrast AAA.

### Scope Highlights (exact `file:line` inventory)

- **Overlays & HC opaque scrims/headers (`U2.1`):**
  - `pwa/src/components/planner/cooks-mode/CooksModeHeroHeader.tsx:170,212,219,239,243,290,326` (`bg-white/95 backdrop-blur-md`, `bg-charcoal/5`, `bg-charcoal/65`, unlocalized `'Recipe'` alt)
  - `pwa/src/components/recipes/HeroPhotoViewer.tsx:31,38,42,55` (`bg-charcoal` → `charcoal-900`, `border-white/40` HC override, silent `onError`)
  - `pwa/src/components/recipes/detail/RecipeDetailHeroAndHeader.tsx:99,122,141` (`bg-charcoal/5`, `bg-cream/90 backdrop-blur-md`, `hasUsableHero` height)
  - `pwa/src/components/recipes/detail/RecipeHeroEditControls.tsx:77,94-97,133` (`bg-cream/95`/`bg-sage-50/95`, `motion-reduce:active:scale-100`)
  - `pwa/src/components/recipes/ActionGearMenu.tsx:101-192` (opaque `bg-cream border-chrome-line`, `motion-reduce:animate-none`)
  - `pwa/src/components/hosting/HostingFullScreenShell.tsx:108,156` (`bg-cream/95 backdrop-blur-sm`)
  - `pwa/src/components/discovery/FamilyNudgeDialog.tsx:88`, `HostingPassThePhone.tsx:672`, `HostingGuestInviteDialog.tsx:113`, `HostingChooseWinnerDialog.tsx:146`, `HostingCancelConfirmDialog.tsx:140`, `AisleOrderSheet.tsx:190`, `PlanningDayChooser.tsx:37`, `AddOrReplaceSheet.tsx:124` (unify modal scrim)
  - `pwa/src/components/planner/GroceryList.tsx:167` (`bg-cream/50`), `GroceryListHeader.tsx:33-34,70,146` (redundant blur, literal `×`, `shadow-terracotta/20`)
- **Raw alpha surfaces & borders (`U2.2`):**
  - `pwa/src/components/home/TonightMenuCard.tsx:24` (`border-white` → `border-chrome-line`)
  - `pwa/src/components/home/command-center/HomeCookedStatusSection.tsx:39,54` (`bg-sage/10` → `bg-sage-50`)
  - `pwa/src/components/home/skip-recovery/SkipRecoveryConflictView.tsx:76-77` (`bg-sage/15`, `bg-terracotta/10`)
  - `pwa/src/components/planner/grocery-list/GroceryAisleSection.tsx:122,127,163,181`, `SectionPicker.tsx:31,108`
  - `pwa/src/app/(app)/recipes/experience/RecipesToolbarAndSearch.tsx:246,314-398`, `RecipesListView.tsx:69,71`
  - `pwa/src/app/(app)/planner/_components/PlannerHeader.tsx:42,102`, `PlannerDayCard.tsx:125,136`, `PlannerDayMealBody.tsx:164-348`, `PlannerDayDishDrawer.tsx:387`
  - `pwa/src/components/capture/manual/ManualCaptureWorkspace.tsx:411-652`, `MultiBundleImportReview.tsx:69-158`, `PhotoCaptureSection.tsx:89-327`, `BundleImportReview.tsx:84,252`, `PdfCapturePanel.tsx:120-124`
  - `pwa/src/components/recipes/detail/RecipeAiUpgradeActions.tsx:58-119`, `RecipeDetailToolbar.tsx:80-164`, `RecipePlanningActionsDock.tsx:88-173`, `RecipeStackCard.tsx:257,292-305`
  - `pwa/src/components/ui/SuccessCard.tsx:35,44,51`, `pwa/src/app/(app)/profile/settings/SettingsPageContent.tsx:31,37`
- **Handoff dock, opacity, focus & copy (`U2.3`–`U2.6`):**
  - `pwa/src/components/common/NavigationHandoffDock.tsx:107,188` (Hearth outlined button + Lucide icon, `opacity-50`)
  - `pwa/src/app/(app)/discovery/page.tsx:111`, `pwa/src/components/hosting/HostingPassThePhone.tsx:791` (hardcoded `fill="#E1AD01"`)
  - `pwa/src/components/hosting/HostingMenuRevealCard.tsx:120,252` (`bg-charcoal-100` vs. `bg-cream text-garden-ink`)
  - `pwa/src/components/hosting/HostingSetupSheet.tsx:73-161` + sibling Hosting sheets (`text-white` → `text-cream-100`, `focus:ring-terracotta/30` → `focus-visible:outline-ink-body`)
  - `pwa/src/components/home/command-center/SavedNonCookingPlanCard.tsx:66-75` (`custom` note copy fallthrough)
  - `pwa/src/components/planner/NonCookingDaySheet.tsx:148` (align selected border with `SkipRecoveryStepOne.tsx:135`)
  - `pwa/src/components/profile/CapturePaceSection.tsx:90-126` (`role="switch"` vs. `Fast`/`No rush` pills + track contrast)
  - `pwa/src/components/profile/AiReadingSettingsSection.tsx:78,205`, `FailedCapturesSection.tsx:117,129,165`, `QuickVotesSettingsSection.tsx:66,105,140`, `PassThePhoneSettingsSection.tsx:86`, `DiscoverySettingsSection.tsx:130,147,151`
  - `pwa/src/components/planner/grocery-list/UnlistedMealIngredientsNotice.tsx:61` (Sunlight notice framing), `RecipeSourcesRegion.tsx:22`, `helpers.ts:36`
  - `pwa/src/components/home/CaptureActivityBar.tsx:189,201,239`, `CaptureActivitySheet.tsx:174,303`
  - `pwa/src/app/(auth)/welcome/WelcomeForm.tsx:86`, `onboarding/page.tsx:60`, `invite/page.tsx:70,87`, `FamilySelector.tsx:73`, `FamilyMemberList.tsx:222`

### Verification Commands for Slice 2A & 2B

```bash
task test:unit -- src/test/visual-contract.test.ts src/test/tokens.test.ts src/components/home src/components/planner src/components/recipes src/components/hosting src/components/discovery src/components/capture src/components/profile
task typecheck
task lint:pwa
```

### Kickoff Prompt

```text
Execute Slices 2A and 2B (U2.1-U2.6) from docs/design/plans/visual-unification-audit-plan.md using TDD. Standardize High Contrast opaque chrome/scrims, replace raw alpha tokens with semantic --role-* tokens, unify NavigationHandoffDock return control, align disabled:opacity-50 and focus-visible:outline-2 outline-offset-4 outline-ink-body, add motion-reduce guards, and fix mismatched fallbacks and role="status" attributes. Verify with the slice commands and Playwright assertCookbookVisualA11y (AA & AAA), then mark Slices 2A/2B [x] in docs/design/plans/visual-unification-audit-plan.md.
```

---

## Ready-to-Execute Brief: Slice 3A — P2 Hygiene, Casing & Micro-Consistency

> **Why this matters (Human context):** Cleans up low-risk semantic HTML, sentence-case typography, swapped testid labels, and minor copy/radius discrepancies.

### Scope

1. **`U3.1` · Explicit `type="button"`:** `TonightMenuCard.tsx:138,148`, `SavedNonCookingPlanCard.tsx:80`, `TonightPivotCard.tsx:164,175,193`, `PlannerDayMealBody.tsx:159,289,343`, `CooksModeHeroHeader.tsx:290`.
2. **`U3.2` · Sentence-case pills/headings:** `pwa/src/locales/{en,fr}/common.json:20` (`common.readyIn`), `TonightMenuCard.tsx:74-75`, `RecipeDetailHeroAndHeader.tsx:286`, `RecipeFiltersSheet.tsx:320,347,373,402`, `OriginalPhotosViewer.tsx:291`, `RecipesToolbarAndSearch.tsx:335-348`.
3. **`U3.3` · Icon/testid/radius polish:** `RecipeStackCard.tsx:292-305` (swapped `stack-swipe-next/back-indicator` testids), `RecipeDetailToolbar.tsx:138` (`Share2` `size={14}` → `18`), `discovery/page.tsx:182,212` vs. `HostingVoteCard.tsx:308,323`, `DiscoveryCard.tsx:142-190` vs. `HostingVoteCard.tsx:152-189`, `PassThePhone.tsx:148` vs. `NavigationHandoffDock.tsx:188`, `TonightSecondaryDishes.tsx:86` vs. `TonightMenuIngredientsSection.tsx:66,121`.
4. **`U3.4` · Copy & link polish:** `EndCard.tsx:124` (`"Add New Recipe"` → `"Add a Recipe"`), `ActionGearMenu.tsx:191` (`"Reindex"` → `"Refresh search"`), `pwa/src/locales/en/planner.json:37` (`"Dishes for {{day}}"`), `pwa/src/locales/en/home.json` (`"Generating link..."` → `…`), `onboarding/page.tsx:49` (`"Who Are You?"` → `"Who are you?"`), `invite/page.tsx:70` (`<a>` → `<Link>`), `GroceryRecipeRow.tsx:107` (verify checked `opacity-60` contrast), `CaptureActivityBar.tsx:239` (allow wrapping for 320px FR).

### Verification Commands for Slice 3A

```bash
task test:unit -- src/locales/locale-integrity.test.ts src/components/recipes src/components/home src/components/planner src/components/discovery src/components/hosting
task typecheck
```

### Kickoff Prompt

```text
Execute Slice 3A (U3.1-U3.4) from docs/design/plans/visual-unification-audit-plan.md using TDD. Fix explicit type="button", switch remaining ALL-CAPS pills/badges to sentence case, reconcile swapped RecipeStackCard testids and icon/radius micro-drift, and align the listed EN/FR copy/fallback/link items. Run the slice verification commands and mark Slice 3A [x] in docs/design/plans/visual-unification-audit-plan.md.
```

---

## Design Artifact Coverage & Harness Backlog

- **Foundational HTML Boards (4 permanent):** `01-foundations-roles-and-type.html`, `02-surfaces-controls-and-recovery.html`, `03-domain-supper-plan-and-week.html`, `04-domain-recipe-cards-and-detail.html` — all pass `task design:check`.
- **Active Unshipped HTML Suites (2 temporary):** `designs/adaptive-ai-cookbook-suite.html`, `designs/hero-photo-viewer-suite.html` — retire once their OpenSpec changes are archived.
- **Permanent Mermaid Journeys (15):** all under `docs/design/visual-language/designs/*-journeys.md`, tracked in `scripts/design/board-owners.json` and validated by `task design:check`.

---

## Deferred / Rethink & Already Executed

- **Intentional Live Shifts (no code fix needed):** `SettingsPageContent.tsx:58` now ships 9 sections (added `AiReadingSettingsSection`); `ContrastSelection.tsx:52` migrated to a Garden `role="switch"` pill. Both are already reflected accurately in Board `02-surfaces-controls-and-recovery.html` and `visual-language-reference.md`.
- **`adaptive-ai-tiers-and-manual-cookbook` Archive Note:** All tasks in `openspec/changes/adaptive-ai-tiers-and-manual-cookbook/tasks.md` are checked `[x]` and its baseline UI is already shipped; consider archiving it after Slice 1B (`U1.8`) aligns the remaining inline fallback copy.

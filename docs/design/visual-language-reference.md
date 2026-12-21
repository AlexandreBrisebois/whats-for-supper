# Family Cookbook Visual Language · Era 3 Reference

Normative visual reference for What's For Supper (WFS). Organized in three coherent industry layers—**Foundations → Functional Patterns → Domain Exemplars**—so routes reuse shared parts rather than inventing page-local habits. Read alongside the [North Star](creative-direction-north-star.md) and [designer skill](../../.agents/skills/designer/SKILL.md). Normative color-science tokens live in [visual identity](../../.agents/skills/designer/visual-identity.md), surface/motion rules live in [surfaces and motion](../../.agents/skills/designer/cookbook-surfaces-and-motion.md), runtime tokens live in [globals.css](../../pwa/src/app/globals.css), and chronological Oct–Nov 2026 design diaries live in the [archived session history](../archive/visual-language-session-history.md).

## Start with the 4 layered schematic boards

- [Board 01 · Layer 1 Foundations: color roles, type & icons](visual-language/01-foundations-roles-and-type.svg)
- [Board 02 · Layer 2 Functional Patterns: surfaces, controls, settings & recovery](visual-language/02-surfaces-controls-and-recovery.svg)
- [Board 03 · Layer 3A Domain: Supper Plan (Tonight, Weekly Planner, Portions & Groceries)](visual-language/03-domain-supper-plan-and-week.svg)
- [Board 04 · Layer 3B Domain: Recipe Cards, Browse Toolbar & Detail Sheet](visual-language/04-domain-recipe-cards-and-detail.svg)

![Board 01: Era 3 dual-mode Standard AA / High Contrast AAA neutral and brand semantic roles (Hearth, Sunlight, cooled herb Garden), Outfit and Inter type scale, context-paired READY IN pills, 48px targets, opacity-50 disabled buttons, outline-ink-body focus ring, bottom navigation with three-state Discovery medallion and Pass-the-Phone Handoff Dock, and 12 shipped Lucide icons.](visual-language/01-foundations-roles-and-type.svg)

![Board 02: Functional pattern grammar—four-tier surface ladder with restricted Standard translucency vs opaque High Contrast chrome, side-by-side card action row and shared Button variants, role-locked aria-pressed choices, 4-card Profile (including Pass the phone) and 7-section Settings stack (auto-saving Usual portions, Quick Votes, Search index, Discovery, Failed captures, Preview features), immediate switches vs auto-saving checkboxes, Cooled Herb celebration, and Planner Portions inline Hearth and Garden recovery cards.](visual-language/02-surfaces-controls-and-recovery.svg)

![Board 03: Supper Plan domain continuity—4 shipped Home Tonight states (TonightPivotCard with CaptureActivityBar, Mystery, and HostingOpenPivotCard; TonightMenuCard with Hosting badge and TonightSecondaryDishes; Cookbook Bookmark SavedNonCookingPlanCard; and CookedSuccessCard) paired with Weekly Planner multi-dish and Hosting rows, inline Portions editor (auto-save on exit, Prepared/Cooked copy, read-only past rows), and Groceries with ArrowUpDown aisle-order trigger, per-aisle progress, source disclosure, and Add an extra composer.](visual-language/03-domain-supper-plan-and-week.svg)

![Board 04: Recipe domain continuity—shipped four-context Recipe Card family (with centered circular LOVE/PASS Discovery overlays and white Browse grid cards), Recipes Browse 6-control toolbar with Hearth planning and Sunlight hosting banners, and RecipeDetailSheet anatomy protecting Cook/GOTO/Share/•••/Close toolbar, hero READY IN, import-issue Flag, and View Original capsules, 48px 2/4/6 preview, Rating -> Notes -> Last cooked/In cooldown -> Ask the Family order, editor-dock conflict recovery, and bottom planning dock with bordered Change day button.](visual-language/04-domain-recipe-cards-and-detail.svg)

> [!NOTE]
> All four boards reflect **only** what the shipped PWA uses today. Every UI file in `pwa/src/app/` and `pwa/src/components/` uses dual-mode `--role-*` semantic tokens, and `LEGACY_ERA_ALLOWLIST` in [visual-contract.test.ts](../../pwa/src/test/visual-contract.test.ts) is empty (`{}`).

## Design & journey SVG suites (`docs/design/visual-language/designs/`)

New surfaces start here: author paired `*-suite.svg` and `*-journeys.svg` boards using the [designer skill](../../.agents/skills/designer/SKILL.md), validate them with `task design:check -- <svg...>` / `task design:render -- <svg...>`, and work back from the boards to OpenSpec against current code.

### Home, Tonight & Pivot Recovery

- [Design · Home Meal Card Ingredient Checklist Suite](visual-language/designs/home-ingredient-checklist-suite.svg)
- [Design · Home Meal Card Ingredient Checklist Journeys](visual-language/designs/home-ingredient-checklist-journeys.svg)
- [Design · Home No-Cook Card Suite (Cookbook Bookmark)](visual-language/designs/cookbook-bookmark-no-cook-suite.svg)
- [Design · Unified Compact Pivot & Recovery Sheet Suite](visual-language/designs/pivot-recovery-sheet-suite.svg)
- [Design · Household Pivot & Recovery Journeys](visual-language/designs/pivot-recovery-journeys.svg)
- [Design · Cook’s Mode Prep, Steps & Completion Suite](visual-language/designs/cooks-mode-suite.svg)
- [Design · Cook’s Mode Entry, Cooking & Recovery Journeys](visual-language/designs/cooks-mode-journeys.svg)
- [Design · Hero Photo Viewer Suite](visual-language/designs/hero-photo-viewer-suite.svg)
- [Design · Hero Photo Viewer Journeys](visual-language/designs/hero-photo-viewer-journeys.svg)

### Capture, Async Progress & Import Recovery

- [Design · Unified Capture Visual Design Suite](visual-language/designs/capture-visual-design-suite.svg)
- [Design · Household Capture & Import Journeys](visual-language/designs/capture-journeys.svg)
- [Design · Capture Progress, Failure Recovery & Success Suite](visual-language/designs/capture-activity-recovery-suite.svg)
- [Design · End-to-End Capture, Parallel Progress & Recovery Journeys](visual-language/designs/capture-activity-recovery-journeys.svg)
- [Design · Adaptive AI Tiers & Family Cookbook Suite](visual-language/designs/adaptive-ai-cookbook-suite.svg)
- [Design · Adaptive AI Tiers & Family Cookbook Journeys](visual-language/designs/adaptive-ai-cookbook-journeys.svg)

### Discovery & Pass-the-Phone

- [Design · Discovery Swipe Deck, Check-In & Matches Suite](visual-language/designs/discovery-voting-suite.svg)
- [Design · Pass the Phone Discovery Handoff Suite](visual-language/designs/pass-the-phone-handoff-suite.svg)
- [Design · Pass the Phone Discovery Handoff Journeys](visual-language/designs/pass-the-phone-handoff-journeys.svg)

### Planner, Multi-Dish & Groceries

- [Design · Planner Multi-Dish Day Card Suite](visual-language/designs/planner-multi-dish-card-suite.svg)
- [Design · Grocery Checklist, Aisles, Sources & Extras Suite](visual-language/designs/grocery-checklist-suite.svg)
- [Design · Grocery Checklist Shopping & Sync Journeys](visual-language/designs/grocery-checklist-journeys.svg)
- [Design · Grocery Aisle Order Trigger & Reorder Sheet Suite](visual-language/designs/grocery-aisle-order-suite.svg)

### We're Hosting & Guest Voting

- [Design · We're Hosting Host & Household UI Suite](visual-language/designs/hosting-occasion-voting-suite.svg)
- [Design · We're Hosting Scoped Guest UI Suite](visual-language/designs/hosting-occasion-voting-guest-suite.svg)
- [Design · We're Hosting Occasion Voting Journeys](visual-language/designs/hosting-occasion-voting-journeys.svg)

### Recipes Browse & Detail

- [Design · Recipes UX: + Add Capture, Sort Toggle & Filter Flyout Suite](visual-language/designs/recipes-ux-suite.svg)
- [Design · Recipe Detail Sheet — Reading, Planning & Editing Suite](visual-language/designs/recipe-detail-sheet-suite.svg)
- [Design · Recipe Detail Day-Picker & Add-or-Replace Flow](visual-language/designs/recipe-detail-day-picker-flow-suite.svg)

### Profile, Settings Portions & Search Reindex

- [Design · Settings Auto-Save Usual Portions, Search Reindex & Discovery Status Suite](visual-language/designs/settings-portions-and-reindex-suite.svg)
- [Design · Settings Auto-Save Usual Portions & Recipe Reindexing Journeys](visual-language/designs/settings-portions-and-reindex-journeys.svg)

### Onboarding & Access

- [Design · Welcome, Onboarding & Invite Links Suite](visual-language/designs/onboarding-and-invite-suite.svg)
- [Design · Onboarding & Invite Cold-Start Journeys](visual-language/designs/onboarding-and-invite-journeys.svg)

## Refined Family Cookbook aesthetic

Food and the household's recipes carry anticipation and belonging. At ordinary mobile text size, let generous photography and a confident **Outfit** recipe title lead on warm cream (`#FDFCF0`, `.cookbook-bg`) and crisp opaque white (`#FFFFFF`) elevated cards (`TonightCardBase`), framed with considered whitespace, coherent rounding, and soft layered depth. Keep supporting **Inter** context calm and readable; do not flatten every surface or make every control compete at equal weight.

The user-supplied composition anchors (`Screenshot_20261026-212933.png` and `Screenshot_20261026-212918.png`, see [archived session history](../archive/visual-language-session-history.md)) establish portrait/5:4 photography hierarchy, deep corner rounding, soft outer elevation, and one dominant action per card. Keep Outfit headings and Inter body/data text; do not introduce extra display fonts, paper textures, or decorative badges.

| Home element                                                  | Era 3 Family Cookbook standard                                                                                                                                                     | Preserve                                                        |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| Food image                                                    | Generous near-square meal photo (`TonightMenuCard`) and 5:4 pivot crop (`TonightPivotCard`); text/actions grow independently                                                       | Subject visibility, responsive reflow, navigation reachability  |
| Recipe title                                                  | Main typographic anchor in Outfit (`text-ink-body`), bold weight, comfortable wrapping                                                                                             | Full EN/FR title on stable readable background                  |
| Context / duration                                            | Quiet `ink-muted` context (`#6E645B` AA -> `#524A43` AAA); sentence-case `Ready in 30m` pill (`bg-terracotta-50 text-hearth-ink` on white card; `bg-cream text-ink-body` on photo) | Existing localized Ready In wrapper and missing-time behavior   |
| Primary CTA (`Cook`, `Make this tonight`, `Search`)           | `bg-hearth-fill text-cream-100` (`#B85542` `4.61:1` AA -> `#7B3829` `8.34:1` AAA); hover `bg-hearth-fill-hover`, pressed `bg-hearth-fill-active`                                   | One dominant action per card, clear label, contrast, focus ring |
| Secondary CTA (`Change plan`, `Take Out`, `Edit supper plan`) | White surface with `1px` `border-hearth-line` and `text-hearth-ink` (`#A44A37` `5.81:1` AA -> `#7B3829` `8.61:1` AAA), `min-h-12` / `min-h-14`                                     | Visibly enabled actions and generous hit areas                  |
| Ingredients disclosure                                        | Left-aligned label and `ChevronDown` with transparent `>= 48 px` touch padding                                                                                                     | Explicit expanded state, keyboard focus, local identity reset   |
| Empty / failed image                                          | Modest icon on warm `cream` slot (`bg-cream text-garden-ink`) rather than a heavy gray slab                                                                                        | Honest state, recipe identity, no invented image                |

## Seven principles for consistent decisions

1. **Lead with the truth about the task.** Make tonight's state, the next action, and its consequence visible before decoration. A candidate, a saved meal, an intentional `Take Out` plan, and a cooked meal are different facts.
2. **Assign colour a role without flattening identity.** Warm cream (`#FDFCF0`) is the canvas; warm espresso-ink charcoal (`ink-body` `#28231F`/`#191512`, `ink-muted` `#6E645B`/`#524A43`) carries reading. Hearth terracotta owns primary actions, personal config, and destructive recovery; Sunlight ochre owns voting highlights; cooled herb Garden (`#4E6E52`/`#3D5940` AA -> `#324D36`/`#243A27` AAA) carries preference, household participation, plans, progress, and celebration. Pair state with words and icons—never hue alone.
3. **Compensate for perceptual lightness asymmetry.** Base terracotta (`#B85542`, $L \approx 0.56$), base sage (`#8A9A5B`, $L \approx 0.66$), and base ochre (`#E1AD01`, $L \approx 0.77$) sit in distinct luminance bands. Never force `"bg-<hue> text-white"` across all hues and never put dark/black ink onto mid-tone `#8A9A5B` or `#E1AD01`.
4. **Use type to explain hierarchy.** Preserve **Outfit** headings and **Inter** body/data. Keep all readable copy at `>= 12 CSS px` (`text-xs` minimum), prefer sentence case (`Ready in 30m`, `Change plan`, `Take Out`) over `< 12 px` tracked all-caps, and preserve semantic heading order.
5. **Make controls look as available as they are.** Enabled secondary actions use clear outlined or tonal surfaces—never disabled-looking gray. Keep pressed, selected, busy, unavailable, and error states distinct and dimensionally stable while busy.
6. **Design for hands and changing space.** Prioritize touch ergonomics (`>= 48 × 48 CSS px` interactive targets), `320 CSS px` reflow, `200%` text scaling, and safe areas above mobile keyboards and bottom navigation.
7. **Say what happens, in both languages.** Use honest action verbs (`Take Out` / `À emporter` records a supper plan rather than placing a food-delivery order), explain partial completion, and allow natural French text expansion without truncation.

## Token & surface contract owners (Layers 1–2)

The complete warm `charcoal` ramp, dual-mode Standard AA / High Contrast AAA `--role-*` matrix, disallowed token ratchet, opaque surface ladder, binary control grammar, and focus/sheet shell rules live with their single canonical owners: [visual identity](../../.agents/skills/designer/visual-identity.md) and [surfaces and motion](../../.agents/skills/designer/cookbook-surfaces-and-motion.md).

### Garden cooled herb roles in source

| Journey                             | Garden semantic role (`Standard AA -> High Contrast AAA`)                                                                                                                                    | Source owner                                                                                                                                                                                                                           |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Matches / celebration (`#5 Cooked`) | `bg-garden-fill` / `from-garden-fill to-garden-fill-deep` (`#4E6E52`->`#3D5940` AA; `#324D36`->`#243A27` AAA) + white/cream text and `bg-white border-garden-line text-garden-ink` `Dismiss` | [SuccessCard](../../pwa/src/components/ui/SuccessCard.tsx)                                                                                                                                                                             |
| Discovery                           | `LOVE` preference overlay (`bg-garden-fill/90 text-white`), `Just planned ✓` badge (`bg-sage-50 border-garden-line text-garden-ink`), `Like` button (`text-garden-ink border-garden-line`)   | [DiscoveryCard](../../pwa/src/components/discovery/DiscoveryCard.tsx), `pwa/src/app/(app)/discovery/page.tsx`                                                                                                                          |
| Planning & non-cooking              | `Ask the Family` switch (`bg-garden-fill`), `NonCooking` options (`bg-sage-50 border-garden-line text-garden-ink`), `TonightPivotCard` icon (`bg-cream text-garden-ink`)                     | [DiscoveryToggleCard](../../pwa/src/components/recipes/DiscoveryToggleCard.tsx), [NonCookingDaySheet](../../pwa/src/components/planner/NonCookingDaySheet.tsx), [TonightPivotCard](../../pwa/src/components/home/TonightPivotCard.tsx) |
| Groceries & Detail                  | Checked icons (`text-garden-ink`), aisle progress (`bg-sage-50 text-garden-ink`), recipe-book source links (`text-garden-ink`), `Like` rating ink (`text-garden-ink`)                        | [GroceryList](../../pwa/src/components/planner/GroceryList.tsx), [RecipeDetailSheet](../../pwa/src/components/recipes/RecipeDetailSheet.tsx)                                                                                           |

## Protected domain flows & bilingual copy

- **Home, Tonight & Capture Activity:** **Cook** opens Cook's Mode without marking cooked; **Change plan** runs backup → original disposition → replacement save (`SkipRecoveryDialog`) before inline `View ingredients` disclosure; **Take Out** records a supper plan (including takeout and delivery) rather than placing an external order; **Cooked (`SuccessCard`)** uses Deep Herb white-on-green and compacts without undoing completion. Parallel async captures surface on Home via the server-backed `CaptureActivityBar` and `CaptureActivitySheet` (honest `Searchable` vs. `Still enriching` stages, inline delete confirmation, and Hearth recovery without global floating toasts).
- **Capture (`/capture`):** Supports `?returnTo=` return flows, collapsed photo staging, web link review, describe-and-generate, PDF confirmation, hero-led shared `.txt` import (editable rating/notes, no `Original` pill), `PairedDuplicateReviewSheet`, and `RecipeImportIssueSheet`.
- **Planner, Multi-Dish, Hosting, Portions & Groceries:** Temporal rows (`bg-cream` past vs. opaque `bg-white` upcoming, `Today` terracotta divider); multi-dish `PlannerDayCard` (collapsed `with...` disclosure; expanded `N dishes · Hide` header, `3px` `garden-fill` Slot 1 accent without a `Primary` pill, `48×48` delete/drag controls, and `+ Add a dish` / `Ajouter un plat`); `We're Hosting` host/family sheets (`HostingSetupSheet`, `HostingOverviewSheet`, `HostingFamilyVoteSheet`, `HostingChooseWinnerDialog`) plus scoped guest `/hosting/[token]` voting and borrowed-turn `HostingPassThePhone`; inline `Portions` mode auto-saving valid edits on exit without a `Review` gate (`Cooked` vs. ahead-of-time `Prepared` without `"Already"`/`"Déjà"`); and `GroceryList` with `48×48` rounded-full `ArrowUpDown` `AisleOrderSheet` reordering and recipe-book source disclosure.
- **Recipes Browse & Detail:** Header `+ Add` (routes to `/capture?returnTo=/recipes`), profile-saved `A–Z` / `Explore` sort toggle left of `Filters`, `RecipeFiltersSheet` retaining `GOTO`, `Stack / List` view switcher, `RecycleBinSheet`, Hearth planning banner, and Sunlight `Adding to {{title}} · {{date}}` hosting banner. `RecipeDetailSheet` protects `Cook` + `GOTO` + `Share` + `•••` (with single-recipe `Reindex`) + `Close`, last-cooked/cooldown status, `2 / 4 / 6` preview, locked **Rating → Notes → Ask the Family** order, direct `aria-pressed` conflict comparison pills, and bottom `Plan for {{day}}` + bordered `48×48` `Change day` button flowing `PlanningDayChooser` → `AddOrReplaceSheet`.
- **Profile & Settings:** `Profile` keeps active member, `Language`, `Contrast` (`Standard` / `High contrast`) directly below `Language`, and per-device `Pass-the-Phone` opt-in. `Settings` keeps `Manage family`, auto-saving `Usual portions` (no `Save` button), `Quick votes`, `Search index`, `Discovery & cooldown status`, `Failed captures`, and `Preview features`.

| Concept              | English                             | French                                 | Notes                                                                  |
| -------------------- | ----------------------------------- | -------------------------------------- | ---------------------------------------------------------------------- |
| Cook action          | Cook                                | Cuisiner                               | Opens Cook's Mode                                                      |
| Change intention     | Change plan                         | Changer le plan                        | Opens recovery                                                         |
| Search / Suggestions | Search / Suggestions                | Recherche / Suggestions                | Recipe selection (not a duration filter)                               |
| Non-cooking plan     | Take Out                            | À emporter                             | Records a plan (includes takeout and delivery), not an order           |
| Blank day            | Leave this day unplanned            | Laisser cette journée sans plan        | Separate Planner action                                                |
| Profile contrast     | Contrast · Standard / High contrast | Contraste · Standard / Contraste élevé | Per-member preference; unset falls back to OS `prefers-contrast: more` |

## Mobile review & automated verification

Before shipping UI work, verify both EN and FR across `320 px` narrow phone (`200%` text scaling), `390×844` phone, and tablet viewports using [visual-a11y-contract.ts](../../pwa/e2e/visual-a11y-contract.ts) (`assertCookbookVisualA11y` with `contrastLevel: 'aa'` for Standard and `contrastLevel: 'aaa'` for High Contrast), [tokens.test.ts](../../pwa/src/test/tokens.test.ts), and [visual-contract.test.ts](../../pwa/src/test/visual-contract.test.ts):

- **Touch targets:** `>= 48 × 48 CSS px` (`min-h-12` / `min-h-14` on `<Button>` and action links), `whitespace` separation, and non-clipped wrapped EN/FR labels.
- **Keyboard & focus:** Visible `:focus-visible` CSS `outline` + `outline-offset` (`outline-ink-body` `#28231F`/`#191512`, `>= 3:1` in light and Forced Colors modes), logical tab order, and focus return from modals/sheets.
- **Composite contrast & motion:** Measure actual composited backgrounds on `.glass-nav` (Standard translucent vs. High Contrast opaque `bg-cream`) and hero `View Original` capsules over light and dark photography; respect `prefers-reduced-motion` and keep busy controls dimensionally stable (`<= 150ms` sheet/page entrances).

## Canonical code & contract owners

| Owner                                                                                                                                                                 | Responsibility                                                                                                                                 |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| [globals.css](../../pwa/src/app/globals.css)                                                                                                                          | Authoritative Era 3 colors, warm charcoal ramp, dual-mode `--role-*` semantic variables, `.cookbook-bg`, `.glass*`, High Contrast `.glass-nav` |
| [Root layout](../../pwa/src/app/layout.tsx) & [ContrastProvider](../../pwa/src/components/common/ContrastProvider.tsx)                                                | Outfit / Inter font loading, `beforeInteractive` `data-contrast` init, member/OS contrast resolution                                           |
| [button.tsx](../../pwa/src/components/ui/button.tsx)                                                                                                                  | Shared Era 3 `<Button>` (`primary`, `secondary`, `ghost`, `danger`, `min-h-12`/`14`, `focus-visible:outline-ink-body`)                         |
| [SolarLoader.tsx](../../pwa/src/components/ui/SolarLoader.tsx) & [ui/index.ts](../../pwa/src/components/ui/index.ts)                                                  | `CookbookLoader` primitive and `SolarLoader` compatibility alias                                                                               |
| [tokens.test.ts](../../pwa/src/test/tokens.test.ts) & [button.test.tsx](../../pwa/src/components/ui/button.test.tsx)                                                  | Monotonic warm neutral luminance, brand parity, Standard AA & High Contrast AAA floors, semantic key parity, and `<Button>` contract           |
| [visual-contract.test.ts](../../pwa/src/test/visual-contract.test.ts)                                                                                                 | Static palette, tonal ochre, sage, micro-type, and zero-entry `LEGACY_ERA_ALLOWLIST` ratchet                                                   |
| [visual-a11y-contract.ts](../../pwa/e2e/visual-a11y-contract.ts)                                                                                                      | Computed composite contrast (`contrastLevel: 'aa' \| 'aaa'`), `>= 48 px` target geometry, and `320 px`/200% reflow helper                      |
| [English](../../pwa/src/locales/en/common.json) & [French](../../pwa/src/locales/fr/common.json)                                                                      | Localized strings                                                                                                                              |
| [check_svgs.py](../../scripts/design/check_svgs.py), [copy-rules.json](../../scripts/design/copy-rules.json), [render_svgs.cjs](../../scripts/design/render_svgs.cjs) | Design SVG static token/floor/copy-rule guard (`task design:check`) and PNG slice renderer (`task design:render`)                              |

## Official grounding

- GC Design System: [colour roles and accessible use](https://design-system.canada.ca/en/styles/colour/), [typographic hierarchy](https://design-system.canada.ca/en/styles/typography/), [buttons](https://design-system.canada.ca/en/components/button/), [button design](https://design-system.canada.ca/en/components/button/design/).
- W3C WCAG 2.2: [text contrast](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html), [non-text contrast](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html), [not colour alone](https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html), [target size](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html), [reflow](https://www.w3.org/WAI/WCAG22/Understanding/reflow.html), [resize text](https://www.w3.org/WAI/WCAG22/Understanding/resize-text.html).
- Apple: [touch and legibility tips](https://developer.apple.com/design/tips/), [layout and safe areas](https://developer.apple.com/design/human-interface-guidelines/layout); Android: [accessible touch targets](https://developer.android.com/develop/ui/compose/accessibility/api-defaults).

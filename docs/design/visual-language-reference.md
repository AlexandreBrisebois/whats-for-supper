# Family Cookbook Visual Language · Era 3 Reference

Normative visual reference for What's For Supper (WFS). Organized in three coherent industry layers—**Foundations → Functional Patterns → Domain Exemplars**—so routes reuse shared parts rather than inventing page-local habits. Read alongside the [North Star](creative-direction-north-star.md) and [designer skill](../../.agents/skills/designer/SKILL.md). Normative color-science tokens live in [visual identity](../../.agents/skills/designer/visual-identity.md), surface/motion rules live in [surfaces and motion](../../.agents/skills/designer/cookbook-surfaces-and-motion.md), runtime tokens live in [globals.css](../../pwa/src/app/globals.css), and chronological Oct–Nov 2026 design diaries live in the [archived session history](../archive/visual-language-session-history.md).

## 4 Permanent Foundational HTML Boards (`docs/design/visual-language/`)

Self-contained single-file HTML boards with synced `--color-*` + `--role-*` tokens from `globals.css`, interactive `Standard AA` / `High contrast AAA` toggle, and `320px` / `390px` / `Desktop` viewport switcher. Zero external CDN or relative CSS dependencies.

- [Board 01 · Layer 1 Foundations: color roles, type & icons](visual-language/01-foundations-roles-and-type.html) — Dual-mode Standard AA / High Contrast AAA neutral & brand semantic roles (Hearth, Sunlight, cooled herb Garden), Outfit and Inter type scale, context-paired `Ready in` pills, `>= 48px` targets, `<Button>` variants, `outline-ink-body` focus ring, `.glass-nav` with 3-state Discovery medallion & Pass-the-Phone Handoff Dock, and 12 shipped Lucide icons.
- [Board 02 · Layer 2 Functional Patterns: surfaces, controls, settings & recovery](visual-language/02-surfaces-controls-and-recovery.html) — 4-tier surface ladder (Standard translucency vs. High Contrast opaque chrome), card action rows, role-locked `aria-pressed` choices, Profile & 9-section Settings stack (noting live `AiReadingSettingsSection` & `ContrastSelection` switch), immediate switches vs. auto-saving checkboxes, Cooled Herb celebration (`SuccessCard`), and Hearth/Garden recovery cards.
- [Board 03 · Layer 3A Domain: Supper Plan (Tonight, Weekly Planner, Portions & Groceries)](visual-language/03-domain-supper-plan-and-week.html) — Home Tonight states (`TonightPivotCard` + `CaptureActivityBar`, Mystery, `HostingOpenPivotCard`, `TonightMenuCard` + Hosting badge + `TonightSecondaryDishes`, `SavedNonCookingPlanCard`, `CookedSuccessCard`), Weekly Planner multi-dish & Hosting rows, inline Portions editor, and Groceries (aisle-order trigger, per-aisle progress, source disclosure, Add an extra composer).
- [Board 04 · Layer 3B Domain: Recipe Cards, Browse Toolbar & Detail Sheet](visual-language/04-domain-recipe-cards-and-detail.html) — Four-context Recipe Card family (Discovery LOVE/PASS overlays & white Browse grid cards), Recipes Browse toolbar with Hearth planning & Sunlight hosting banners, and `RecipeDetailSheet` anatomy (`Cook` / `GOTO` / `Share` / `•••` / `Close`, hero `Ready in`, import-issue Flag, `View Original` capsule, `2 / 4 / 6` preview, Rating → Notes → Last cooked/cooldown → Ask the Family order, conflict recovery, and bottom planning dock).

> [!NOTE]
> Foundational boards reflect shipped PWA patterns validated against `pwa/src/` and `pwa/src/locales/{en,fr}/*.json`. Known live-app `"1 app feel"` inconsistencies discovered during migration are tracked (not silently fixed) in [visual-unification-audit-plan.md](plans/visual-unification-audit-plan.md). All UI files in `pwa/src/app/` and `pwa/src/components/` use dual-mode `--role-*` semantic tokens (`LEGACY_ERA_ALLOWLIST` in [visual-contract.test.ts](../../pwa/src/test/visual-contract.test.ts) is empty).

## Temporary Active Unshipped HTML Suites (`docs/design/visual-language/designs/`)

Self-contained interactive HTML suites for active OpenSpec changes. Both distinguish already-shipped baseline UI from **`Planned / Unshipped`** targets and will be retired once their OpenSpec changes are archived (live PWA code + Playwright [visual-a11y-contract.ts](../../pwa/e2e/visual-a11y-contract.ts) own shipped pixels).

- [Suite · Adaptive AI Tiers & Family Cookbook (`Planned / Unshipped` targets)](visual-language/designs/adaptive-ai-cookbook-suite.html) — Tracks remaining alignment between live baseline and `openspec/changes/adaptive-ai-tiers-and-manual-cookbook/`.
- [Suite · Hero Photo Viewer (`Planned / Unshipped` targets)](visual-language/designs/hero-photo-viewer-suite.html) — Tracks Cook's Mode visible `48×48` expand cue and tablet sizing for `openspec/changes/hero-photo-viewer/`.

## 15 Permanent Markdown + Mermaid Journeys (`docs/design/visual-language/designs/`)

Code-validated flowcharts, state transitions, edge-case/recovery paths, and EN/FR copy tables checked by `task design:check` ([check_designs.py](../../scripts/design/check_designs.py)).

### Home, Tonight, Cook’s Mode & Pivot Recovery

- [Journeys · Home Meal Card Ingredient Checklist](visual-language/designs/home-ingredient-checklist-journeys.md)
- [Journeys · Household Pivot, Recovery & Cookbook Bookmark](visual-language/designs/pivot-recovery-journeys.md) _(absorbs retired no-cook bookmark suite)_
- [Journeys · Cook’s Mode Entry, Cooking & Recovery](visual-language/designs/cooks-mode-journeys.md)
- [Journeys · Hero Photo Viewer](visual-language/designs/hero-photo-viewer-journeys.md) _(marks unshipped Cook’s Mode cue `Planned / Unshipped`)_

### Capture, Async Progress & Adaptive AI

- [Journeys · Household Capture & Import](visual-language/designs/capture-journeys.md)
- [Journeys · End-to-End Capture, Parallel Progress & Recovery](visual-language/designs/capture-activity-recovery-journeys.md)
- [Journeys · Adaptive AI Tiers & Family Cookbook](visual-language/designs/adaptive-ai-cookbook-journeys.md)

### Discovery, Pass-the-Phone & Hosting

- [Journeys · Discovery Voting, Check-In & Matches](visual-language/designs/discovery-voting-journeys.md) _(extracted from retired Discovery suite)_
- [Journeys · Pass the Phone Discovery Handoff](visual-language/designs/pass-the-phone-handoff-journeys.md)
- [Journeys · We're Hosting Occasion & Guest Voting](visual-language/designs/hosting-occasion-voting-journeys.md) _(covers host, household & scoped `/hosting/[token]` guest voting)_

### Planner, Multi-Dish & Groceries

- [Journeys · Planner Multi-Dish Day Card](visual-language/designs/planner-multi-dish-journeys.md) _(extracted from retired multi-dish suite)_
- [Journeys · Grocery Checklist, Aisle Order, Shopping & Sync](visual-language/designs/grocery-checklist-journeys.md) _(absorbs retired aisle-order suite)_

### Recipes Browse, Detail, Settings & Onboarding

- [Journeys · Recipes Browse, Detail Sheet & Day Picker](visual-language/designs/recipes-and-detail-journeys.md) _(consolidates retired Recipes UX, Detail Sheet & Day Picker suites)_
- [Journeys · Settings Auto-Save Usual Portions & Recipe Reindexing](visual-language/designs/settings-portions-and-reindex-journeys.md)
- [Journeys · Onboarding & Invite Cold-Start](visual-language/designs/onboarding-and-invite-journeys.md)

## Future Design Work (4-Tier Ladder)

Choose the lightest artifact that makes the decision clear:

| Tier                        | When to use                                                                | Artifact                                                                                                                          | Lifecycle                                                                           |
| :-------------------------- | :------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------- |
| **1. Small tweak**          | Copy adjustment, spacing, minor bug fix, existing component reuse          | Code + tests only (no design artifact)                                                                                            | Permanent in code/tests                                                             |
| **2. New flow or recovery** | Entry points, decisions, handoffs, async states, failure/recovery paths    | Markdown + Mermaid `docs/design/visual-language/designs/<slug>-journeys.md`                                                       | Permanent; checked by `task design:check`                                           |
| **3. Major screen reshape** | New screen anatomy, multi-state sheet layout, or novel interaction grammar | Temporary self-contained HTML prototype in `docs/design/visual-language/designs/<slug>-suite.html` (tagged `Planned / Unshipped`) | Retire/delete once shipped; live PWA + `visual-a11y-contract.ts` own shipped pixels |
| **4. Visual mood**          | Exploring photography warmth, culinary tone, or editorial direction        | `generate_image` exploration asset                                                                                                | Reference only; never shipped as UI contract                                        |

## Refined Family Cookbook aesthetic

Food and the household's recipes carry anticipation and belonging. At ordinary mobile text size, let generous photography and a confident **Outfit** recipe title lead on warm cream (`#FDFCF0`, `.cookbook-bg`) and crisp opaque white (`#FFFFFF`) elevated cards (`TonightCardBase`), framed with considered whitespace, coherent rounding, and soft layered depth. Keep supporting **Inter** context calm and readable; do not flatten every surface or make every control compete at equal weight.

| Home element                                                  | Era 3 Family Cookbook standard                                                                                                                                                     | Preserve                                                        |
| :------------------------------------------------------------ | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------- |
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
| :---------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Matches / celebration (`#5 Cooked`) | `bg-garden-fill` / `from-garden-fill to-garden-fill-deep` (`#4E6E52`->`#3D5940` AA; `#324D36`->`#243A27` AAA) + white/cream text and `bg-white border-garden-line text-garden-ink` `Dismiss` | [SuccessCard](../../pwa/src/components/ui/SuccessCard.tsx)                                                                                                                                                                             |
| Discovery                           | `LOVE` preference overlay (`bg-garden-fill/90 text-white`), `Just planned ✓` badge (`bg-sage-50 border-garden-line text-garden-ink`), `Like` button (`text-garden-ink border-garden-line`)   | [DiscoveryCard](../../pwa/src/components/discovery/DiscoveryCard.tsx), `pwa/src/app/(app)/discovery/page.tsx`                                                                                                                          |
| Planning & non-cooking              | `Ask the Family` switch (`bg-garden-fill`), `NonCooking` options (`bg-sage-50 border-garden-line text-garden-ink`), `TonightPivotCard` icon (`bg-cream text-garden-ink`)                     | [DiscoveryToggleCard](../../pwa/src/components/recipes/DiscoveryToggleCard.tsx), [NonCookingDaySheet](../../pwa/src/components/planner/NonCookingDaySheet.tsx), [TonightPivotCard](../../pwa/src/components/home/TonightPivotCard.tsx) |
| Groceries & Detail                  | Checked icons (`text-garden-ink`), aisle progress (`bg-sage-50 text-garden-ink`), recipe-book source links (`text-garden-ink`), `Like` rating ink (`text-garden-ink`)                        | [GroceryList](../../pwa/src/components/planner/GroceryList.tsx), [RecipeDetailSheet](../../pwa/src/components/recipes/RecipeDetailSheet.tsx)                                                                                           |

## Protected domain flows & bilingual copy

- **Home, Tonight & Capture Activity:** **Cook** opens Cook's Mode without marking cooked; **Change plan** runs backup → original disposition → replacement save (`SkipRecoveryDialog`) before inline `View ingredients` disclosure; **Take Out** records a supper plan (including takeout and delivery) rather than placing an external order; **Cooked (`SuccessCard`)** uses Deep Herb white-on-green and compacts without undoing completion. Parallel async captures surface on Home via `CaptureActivityBar` and `CaptureActivitySheet`.
- **Capture (`/capture`):** Supports `?returnTo=` return flows, collapsed photo staging, web link review, describe-and-generate, PDF confirmation, hero-led shared `.txt` import, `PairedDuplicateReviewSheet`, `RecipeImportIssueSheet`, and adaptive `ManualCaptureWorkspace` / `MultiBundleImportReview` / `PausedAiCaptureNotice` baseline.
- **Planner, Multi-Dish, Hosting, Portions & Groceries:** Temporal rows (`bg-cream` past vs. opaque `bg-white` upcoming, `Today` terracotta divider); multi-dish `PlannerDayCard` (`with...` disclosure, `N dishes · Hide`, `3px` `garden-fill` Slot 1 accent, `+ Add a dish` / `Ajouter un plat`); `We're Hosting` host/family sheets + scoped guest `/hosting/[token]` voting and borrowed-turn `HostingPassThePhone`; inline `Portions` mode auto-saving valid edits on exit (`Cooked` vs. ahead-of-time `Prepared`); and `GroceryList` with `AisleOrderSheet` reordering and recipe-book source disclosure.
- **Recipes Browse & Detail:** Header `+ Add` (`/capture?returnTo=/recipes`), `A–Z` / `Explore` sort toggle, `RecipeFiltersSheet`, `Stack / List` switcher, `RecycleBinSheet`, Hearth planning banner, and Sunlight hosting banner. `RecipeDetailSheet` protects `Cook` + `GOTO` + `Share` + `•••` + `Close`, last-cooked/cooldown status, `2 / 4 / 6` preview, locked **Rating → Notes → Ask the Family** order, direct `aria-pressed` conflict comparison pills, and bottom `Plan for {{day}}` + bordered `Change day` button flowing `PlanningDayChooser` → `AddOrReplaceSheet`.
- **Profile & Settings:** `Profile` keeps active member, `Language`, `Contrast` (`ContrastSelection` switch in live source), and per-device `Pass-the-Phone` opt-in. `Settings` currently ships **9 sections** (`Manage family`, auto-saving `Usual portions`, `Quick votes`, `Recipe Assistant / AiReadingSettingsSection`, `Capture pace`, `Recipe search`, `Discovery & cooldown status`, `Failed imports`, and `Preview features`).

| Concept              | English                             | French                                 | Notes                                                                  |
| :------------------- | :---------------------------------- | :------------------------------------- | :--------------------------------------------------------------------- |
| Cook action          | Cook                                | Cuisiner                               | Opens Cook's Mode                                                      |
| Change intention     | Change plan                         | Changer le plan                        | Opens recovery                                                         |
| Search / Suggestions | Search / Suggestions                | Recherche / Suggestions                | Recipe selection (not a duration filter)                               |
| Non-cooking plan     | Take Out                            | À emporter                             | Records a plan (includes takeout and delivery), not an order           |
| Blank day            | Leave this day unplanned            | Laisser cette journée sans plan        | Separate Planner action                                                |
| Profile contrast     | Contrast · Standard / High contrast | Contraste · Standard / Contraste élevé | Per-member preference; unset falls back to OS `prefers-contrast: more` |

## Mobile review & automated verification

Before shipping UI work, verify both EN and FR across `320 px` narrow phone (`200%` text scaling), `390×844` phone, and tablet viewports using [visual-a11y-contract.ts](../../pwa/e2e/visual-a11y-contract.ts) (`assertCookbookVisualA11y` with `contrastLevel: 'aa'` for Standard and `contrastLevel: 'aaa'` for High Contrast), [tokens.test.ts](../../pwa/src/test/tokens.test.ts), and [visual-contract.test.ts](../../pwa/src/test/visual-contract.test.ts):

- **Touch targets:** `>= 48 × 48 CSS px` (`min-h-12` / `min-h-14` on `<Button>` and action links), whitespace separation, and non-clipped wrapped EN/FR labels.
- **Keyboard & focus:** Visible `:focus-visible` CSS `outline` + `outline-offset` (`outline-ink-body` `#28231F`/`#191512`, `>= 3:1` in light and Forced Colors modes), logical tab order, and focus return from modals/sheets.
- **Composite contrast & motion:** Measure actual composited backgrounds on `.glass-nav` (Standard translucent vs. High Contrast opaque `bg-cream`) and hero `View Original` capsules over light and dark photography; respect `prefers-reduced-motion` and keep busy controls dimensionally stable (`<= 150ms` sheet/page entrances).

## Canonical code & contract owners

| Owner                                                                                                                                                                                                                                                | Responsibility                                                                                                                                      |
| :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------- |
| [globals.css](../../pwa/src/app/globals.css)                                                                                                                                                                                                         | Authoritative Era 3 colors, warm charcoal ramp, dual-mode `--role-*` semantic variables, `.cookbook-bg`, `.glass*`, High Contrast `.glass-nav`      |
| [Root layout](../../pwa/src/app/layout.tsx) & [ContrastProvider](../../pwa/src/components/common/ContrastProvider.tsx)                                                                                                                               | Outfit / Inter font loading, `beforeInteractive` `data-contrast` init, member/OS contrast resolution                                                |
| [button.tsx](../../pwa/src/components/ui/button.tsx)                                                                                                                                                                                                 | Shared Era 3 `<Button>` (`primary`, `secondary`, `ghost`, `danger`, `focus-visible:outline-ink-body`)                                               |
| [SolarLoader.tsx](../../pwa/src/components/ui/SolarLoader.tsx) & [ui/index.ts](../../pwa/src/components/ui/index.ts)                                                                                                                                 | `CookbookLoader` primitive and `SolarLoader` compatibility alias                                                                                    |
| [tokens.test.ts](../../pwa/src/test/tokens.test.ts) & [button.test.tsx](../../pwa/src/components/ui/button.test.tsx)                                                                                                                                 | Monotonic warm neutral luminance, brand parity, Standard AA & High Contrast AAA floors, semantic key parity, and `<Button>` contract                |
| [visual-contract.test.ts](../../pwa/src/test/visual-contract.test.ts)                                                                                                                                                                                | Static palette, tonal ochre, sage, micro-type, and zero-entry `LEGACY_ERA_ALLOWLIST` ratchet                                                        |
| [visual-a11y-contract.ts](../../pwa/e2e/visual-a11y-contract.ts)                                                                                                                                                                                     | Computed composite contrast (`contrastLevel: 'aa' \| 'aaa'`), `>= 48 px` target geometry, and `320 px`/200% reflow helper                           |
| `pwa/src/locales/{en,fr}/*.json` (`common`, `home`, `planner`, `recipes`, `capture`, `grocery`, `household`, `hosting-host`, `hosting-guest`, `demo-reset`)                                                                                          | Localized domain string catalogs verified by [locale-integrity.test.ts](../../pwa/src/locales/locale-integrity.test.ts)                             |
| [check_designs.py](../../scripts/design/check_designs.py), [copy-rules.json](../../scripts/design/copy-rules.json), [check_stale_boards.py](../../scripts/design/check_stale_boards.py), [board-owners.json](../../scripts/design/board-owners.json) | Design HTML token/floor/48px/copy guard, Mermaid linter, stray-SVG rejection (`task design:check`), and board staleness check (`task design:stale`) |

## Official grounding

- GC Design System: [colour roles and accessible use](https://design-system.canada.ca/en/styles/colour/), [typographic hierarchy](https://design-system.canada.ca/en/styles/typography/), [buttons](https://design-system.canada.ca/en/components/button/), [button design](https://design-system.canada.ca/en/components/button/design/).
- W3C WCAG 2.2: [text contrast](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html), [non-text contrast](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html), [not colour alone](https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html), [target size](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html), [reflow](https://www.w3.org/WAI/WCAG22/Understanding/reflow.html), [resize text](https://www.w3.org/WAI/WCAG22/Understanding/resize-text.html).
- Apple: [touch and legibility tips](https://developer.apple.com/design/tips/), [layout and safe areas](https://developer.apple.com/design/human-interface-guidelines/layout); Android: [accessible touch targets](https://developer.android.com/develop/ui/compose/accessibility/api-defaults).

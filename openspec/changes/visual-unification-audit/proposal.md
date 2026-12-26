# Proposal

## Why

The WFS Design System Migration audit of live `pwa/src/` components and `pwa/src/locales/{en,fr}/*.json` against the Era 3 visual language rubric found remaining cross-screen inconsistencies: sub-`48px` touch targets (`32px`/`44px`), a missing visible Cook's Mode hero expand cue, sluggish `700ms` auth entrances without reduced-motion guards, duplicate drag handles on expanded Planner day drawers, green (`bg-garden-fill`) non-mutating navigation and save buttons, translucent `.glass` / `backdrop-blur` chrome leaking into High Contrast AAA, raw alpha palette tokens (`bg-charcoal/5`, `bg-sage/10`, `bg-terracotta/15`, `border-white`), hardcoded star hex fills (`#E1AD01`), disabled-opacity and focus-outline drift, legacy technical jargon fallbacks, and minor sentence-case / `type="button"` / testid inconsistencies.

## Outcome and Scope

Bring all audited PWA surfaces and EN/FR locales into full Era 3 "1 App Feel" conformance across Standard AA and High Contrast AAA (`320px` and `200%` text scale) with zero API, OpenAPI, or database contract changes.

### Resolved Decisions

- **D1 (`SearchIndexSection` copy parity — Option A):** Replace stale inline `t()` fallback literals in `pwa/src/components/profile/SearchIndexSection.tsx`, `SearchIndexSection.test.tsx`, and `pwa/src/lib/api/management.ts` with the plain household wording from `pwa/src/locales/en/recipes.json` and keep the action hidden when `actionableCount === 0`.
- **D2 (Pass-the-Phone dock placement — Option B):** Keep guest `HostingPassThePhone.tsx` docked at the top (avoiding mobile Safari bottom-bar viewport shifts on `/hosting/[token]`) and household `NavigationHandoffDock.tsx` docked at the bottom, while unifying both return controls onto Hearth outlined button chrome with a Lucide `ArrowLeft` icon.

### Consequential Exclusions

- **Intentional live structural shifts (no code change):** `SettingsPageContent.tsx` shipping 9 sections (including `AiReadingSettingsSection`) and `ContrastSelection.tsx` using a Garden `role="switch"` pill are already reflected in Board `02-surfaces-controls-and-recovery.html` and `docs/design/visual-language-reference.md`.
- **Backend & OpenAPI contracts:** Out of scope; no changes under `api/` or `specs/openapi/`.

## What Changes

- **P0 Touch targets, motion, hero cue & drag affordance (Slice 1A):** Raise all audited `32px`/`44px` controls (including `Button` `size="sm"`) to `>= 48px`; render the visible `48×48` `Maximize2` expand cue in `CooksModeHeroHeader.tsx`; tighten `WelcomeForm.tsx` and `onboarding/page.tsx` entrances to `duration-150 motion-reduce:animate-none`; hide the day-level drag handle while `PlannerDayDishDrawer.tsx` is expanded.
- **P0 Role color, High Contrast chrome & jargon cleanup (Slice 1B):** Replace `bg-garden-fill` on `DiscoverySettingsSection.tsx` nav link and `GroceryExtraRow.tsx` Save with Hearth tokens; replace `.glass border-white/20` in `SupperServingsRows.tsx` with opaque `bg-white border-chrome-line`; switch `CooksModeContextBanners.tsx` progress fill to `var(--role-hearth-fill)` and `border-chrome-line`; align `SearchIndexSection` and `management.ts` fallback literals with plain household EN copy.
- **P1 High Contrast surfaces, raw alpha tokens & control grammar (Slices 2A–2B):** Standardize High Contrast opaque overlays/scrims/headers; replace raw alpha palette utilities and hardcoded `#E1AD01` stars with semantic `--role-*` / Era 3 warm cream tokens; unify `NavigationHandoffDock` return control, `disabled:opacity-50`, `focus-visible:outline-2 outline-offset-4 outline-ink-body`, `motion-reduce:` guards, `role="status"` loading feedback, `HeroPhotoViewer` error handling, and mismatched `t()` fallbacks/sheet states.
- **P2 Hygiene, sentence casing & micro-consistency (Slice 3A):** Add explicit `type="button"` on interactive buttons; switch remaining ALL-CAPS badges/pills/headings to sentence case; fix swapped `RecipeStackCard` swipe testids, `Share2` icon sizing, and minor modal/card radius and EN/FR copy discrepancies.

## Capabilities

### New Capabilities

<!-- None. All visual conformance rules belong under visual-design-contract. -->

### Modified Capabilities

- `visual-design-contract`: Extend shared `Button` `48px` target coverage to `size="sm"` and codify cross-surface Era 3 conformance for `>= 48px` touch targets, semantic role color discipline, High Contrast AAA opaque chrome, reduced-motion/focus/disabled grammar, and plain household fallback copy.

## Impact

- **PWA components & locales:** `pwa/src/components/{ui,identity,common,home,planner,recipes,capture,discovery,hosting,profile}/**`, `pwa/src/app/(auth)/**`, `pwa/src/app/(app)/{planner,recipes,discovery,profile}/**`, `pwa/src/lib/api/management.ts`, `pwa/src/locales/{en,fr}/*.json`.
- **Tests:** Vitest component, token, locale, and visual-contract suites under `pwa/src/**/*.test.{ts,tsx}`, plus Playwright `assertCookbookVisualA11y` AA & AAA checks under `pwa/e2e/*.spec.ts`.
- **Coordination:** Reconciles `CooksModeHeroHeader` expand cue (`U1.2`) with active change `hero-photo-viewer`.

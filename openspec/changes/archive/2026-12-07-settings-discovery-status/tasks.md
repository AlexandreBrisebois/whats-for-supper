# Tasks

## 1. Read-only Discovery and Cooldown Status Endpoint & Contract

**Outcome and scenarios:** Authenticated `GET /api/management/discovery-status` returns persisted `inDiscoveryCount` and `inCooldownCount` across ready, undeleted recipes without recomputing cooked cooldown (`recipe-discovery`: _Return persisted Discovery and cooldown counts_, _Read does not recompute cooked cooldown_).
**Owners and boundaries:** `specs/openapi/paths/management.yaml`, `specs/openapi/schemas/management.yaml`, `specs/openapi.yaml`, `api/src/RecipeApi/Controllers/ManagementController.cs`, `pwa/src/lib/api/generated/`, `pwa/src/lib/api/management.ts`, and `pwa/e2e/mocks/` if management status routes are mocked in E2E.
**Dependencies and prerequisites:** None.
**Acceptance boundary:** Backend controller/integration test against real `RecipeDbContext` (verifying `IsReady`, `DeletedAt == null`, `IsDiscoverable`, `CookedSuppressed`, and no mutation on read) plus OpenAPI bundle + Kiota client generation.

- [x] 1.1 Add a failing backend test in `api/tests/` asserting `GET /api/management/discovery-status` returns HTTP 200 with persisted `inDiscoveryCount` (`IsReady && DeletedAt == null && IsDiscoverable`) and `inCooldownCount` (`IsReady && DeletedAt == null && CookedSuppressed`) and does not mutate `CookedSuppressed` or `IsDiscoverable`; run `dotnet test` on the targeted filter and observe failure before implementation.
- [x] 1.2 Add `GET /api/management/discovery-status` (`ManagementDiscoveryStatusResponse` with required `inDiscoveryCount` and `inCooldownCount`) to `specs/openapi/paths/management.yaml` and `specs/openapi/schemas/management.yaml`, implement `GetDiscoveryStatus` in `api/src/RecipeApi/Controllers/ManagementController.cs`, run `task contract:sync` (or bundle `specs/openapi.yaml` and regenerate `pwa/src/lib/api/generated/`), add `getDiscoveryStatus()` in `pwa/src/lib/api/management.ts`, and verify the backend test passes.
- [x] 1.3 Update any Playwright management mock handlers in `pwa/e2e/` to handle `GET /api/management/discovery-status` with `{ inDiscoveryCount, inCooldownCount }` and verify `npm run typecheck` in `pwa/`.

## 2. Settings Discovery Status Card, Navigation & How It Works Flyout

**Outcome and scenarios:** `/profile/settings` renders the **Discovery** card strictly below **Search index** (and above **Failed captures**) with read-only **In discovery** and **In cooldown** tiles (including `0` cooldown), solid Garden **View discovery recipes** navigation to `/recipes?discoverableOnly=true`, loading/error recovery, and the **How it works** / **Hide details** flyout (`recipe-discovery`: _Render Discovery and cooldown counts below Search index_, _Render zero cooldown state without hiding the tile_, _Surface loading and recoverable error states_, _Open Recipes filtered to Discovery_, _Toggle the How it works flyout_).
**Owners and boundaries:** `pwa/src/components/profile/DiscoverySettingsSection.tsx`, `pwa/src/app/(app)/profile/settings/SettingsPageContent.tsx`, `pwa/src/locales/en/common.json`, `pwa/src/locales/fr/common.json`, and unit/E2E tests.
**Dependencies and prerequisites:** Task 1 (`getDiscoveryStatus()` and generated client types); visual design in `docs/design/visual-language/designs/settings-portions-and-reindex-suite.svg`.
**Acceptance boundary:** Vitest unit tests (`DiscoverySettingsSection.test.tsx`, `SettingsPageContent` order test, `visual-contract.test.ts`, `tokens.test.ts`) plus Playwright E2E + `assertCookbookVisualA11y` on `/profile/settings` in Standard AA and High Contrast AAA (`320 px` EN/FR reflow).

- [x] 2.1 Add failing Vitest unit tests in `pwa/src/components/profile/DiscoverySettingsSection.test.tsx` and `pwa/src/app/(app)/profile/settings/page.test.tsx` covering placement strictly below `SearchIndexSection`, `In discovery` / `In cooldown` counts (including `0`), loading and retry error states, `/recipes?discoverableOnly=true` navigation, and **How it works** / **Hide details** flyout toggle; run `npx vitest run` on those files and observe failure.
- [x] 2.2 Implement `DiscoverySettingsSection.tsx` using Era 3 semantic role tokens (`bg-sage-50`, `border-garden-line`, `text-garden-ink`, `bg-garden-fill`, `border-chrome-line`, `text-ink-body`, `text-ink-muted`), mount it in `SettingsPageContent.tsx` strictly below `SearchIndexSection`, add EN/FR strings in `pwa/src/locales/en/common.json` and `pwa/src/locales/fr/common.json`, and verify the unit tests plus `visual-contract.test.ts` and `tokens.test.ts` pass.
- [x] 2.3 Add or extend a Playwright E2E check for `/profile/settings` verifying the Discovery card order, navigation to `/recipes?discoverableOnly=true`, flyout toggle, and `assertCookbookVisualA11y` in Standard AA and High Contrast AAA (`320 px` EN/FR); run the targeted Playwright test and confirm it passes.

## 3. Remove Top-Toolbar Discovery Toggle on `/recipes`

**Outcome and scenarios:** `/recipes` top toolbar omits the **All / Discovery** toggle while Search **Filters** (`RecipeFiltersSheet`) retains `discoverableOnly` and `/recipes?discoverableOnly=true` continues to initialize the Discovery filter (`recipe-search`: _Omit Discovery toggle from the Recipes top toolbar_, _Synchronize applied scope and discard unapplied scope drafts_).
**Owners and boundaries:** `pwa/src/app/(app)/recipes/experience/RecipesToolbarAndSearch.tsx`, `pwa/src/app/(app)/recipes/RecipesExperience.tsx` (if `onToggleDiscoverable` prop is removed), `pwa/src/components/recipes/RecipeFiltersSheet.tsx`, and `/recipes` tests.
**Dependencies and prerequisites:** None (independent of Tasks 1–2; `/recipes?discoverableOnly=true` entry tested alongside Task 2).
**Acceptance boundary:** Vitest tests in `pwa/src/app/(app)/recipes/` and `pwa/src/components/recipes/RecipeFiltersSheet.test.tsx`.

- [x] 3.1 Update or add Vitest assertions in `pwa/src/app/(app)/recipes/page.test.tsx` (and `page.search-visibility.test.tsx` / `RecipesToolbarAndSearch` callers) verifying `stack-toggle-discoverable` is absent from the top toolbar while Search Filters `discoverableOnly` and `/recipes?discoverableOnly=true` remain active; run `npx vitest run` on affected files and observe failure.
- [x] 3.2 Remove the `stack-toggle-discoverable` button and unused `onToggleDiscoverable` wiring from `pwa/src/app/(app)/recipes/experience/RecipesToolbarAndSearch.tsx` (and parent callers), preserving `isDiscoverableOnly` in `RecipeFiltersSheet` and `useRecipesSearchController`; rerun affected Vitest tests and confirm green.

## 4. Final Integration and Verification

- [x] 4.1 Reconcile all `recipe-discovery` and `recipe-search` scenarios against `docs/design/visual-language/designs/settings-portions-and-reindex-suite.svg`, review `git diff` against the authorized scope, and run `task verify` (or the required backend + PWA + contract verification suite) with the complete changed-path set.

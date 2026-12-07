# Proposal

## Why

Households looking at `/profile/settings` can see how many recipes are indexed for search (`SearchIndexSection`), but have no visibility into how many recipes are currently eligible for Discovery voting versus temporarily paused in cooked cooldown—nor a direct way to jump from Settings to the Discovery-filtered recipe list. Without this status, recently cooked recipes disappearing from the Discovery stack can look missing or broken instead of intentionally resting.

## Outcome and Scope

`/profile/settings` displays a **Discovery** status card strictly below **Search index** (and above **Failed captures**), matching `docs/design/visual-language/designs/settings-portions-and-reindex-suite.svg`:

- Two read-only status tiles without duplicated numbers: **In discovery** (`bg-sage-50`, `border-garden-line`, `text-garden-ink`) and **In cooldown** (`charcoal-50`, `border-chrome-line`, `text-ink-body` / `text-ink-muted`).
- A solid Garden navigation button (**View discovery recipes**, `bg-garden-fill`, `text-cream-100`) that navigates to `/recipes?discoverableOnly=true`.
- A collapsed-by-default **How it works** disclosure (`text-garden-ink`, toggling to **Hide details** with a `bg-cream` `border-chrome-line` flyout and a `text-garden-ink` closing line) matching existing Settings flyouts (`QuickVotesSettingsSection`, `PassThePhoneSettingsSection`).

**Out of scope:** Changing cooldown calculation, Dreaming reconciliation, `SearchIndexSection` behavior (beyond any visual alignment if separately requested), or adding new cooldown tuning knobs.

## What Changes

- Add an authenticated read-only `GET /api/management/discovery-status` endpoint returning persisted counts of ready, undeleted recipes currently in discovery (`isDiscoverable`) and in cooked cooldown (`cookedSuppressed`), without recomputing cooldown on read.
- Add the OpenAPI operation and schema in `specs/openapi/paths/management.yaml` and `specs/openapi/schemas/management.yaml`, bundle `specs/openapi.yaml`, and regenerate the TypeScript client (`pwa/src/lib/api/generated/`).
- Add `getDiscoveryStatus` in `pwa/src/lib/api/management.ts`.
- Add `DiscoverySettingsSection` (`pwa/src/components/profile/DiscoverySettingsSection.tsx`) and mount it in `pwa/src/app/(app)/profile/settings/SettingsPageContent.tsx` strictly below `SearchIndexSection` and above `FailedCapturesSection`.
- Remove the **All / Discovery** toggle (`stack-toggle-discoverable`) from the top toolbar of `/recipes` (`pwa/src/app/(app)/recipes/experience/RecipesToolbarAndSearch.tsx`), keeping `discoverableOnly` as a filter inside Search Filters (`pwa/src/components/recipes/RecipeFiltersSheet.tsx`) and honoring `/recipes?discoverableOnly=true` on entry.
- Add EN/FR localization strings in `pwa/src/locales/en/common.json` and `pwa/src/locales/fr/common.json`.

## Capabilities

### New Capabilities

<!-- None: Discovery preferences and status in Settings belong to the existing `recipe-discovery` capability. -->

### Modified Capabilities

- `recipe-discovery`: Add a `/profile/settings` Discovery status card below `Search index` showing persisted **In discovery** and **In cooldown** counts, a **View discovery recipes** navigation button to `/recipes?discoverableOnly=true`, a collapsed-by-default **How it works** disclosure explaining Discovery eligibility, cooldown, and library searchability, and the backing read-only `GET /api/management/discovery-status` endpoint.
- `recipe-search`: Remove the top-toolbar **All / Discovery** toggle from `/recipes` while retaining `discoverableOnly` inside Search Filters and `/recipes?discoverableOnly=true` URL entry.

## Impact

- **API & Contract:** `specs/openapi/paths/management.yaml`, `specs/openapi/schemas/management.yaml`, `specs/openapi.yaml`, `api/src/RecipeApi/Controllers/ManagementController.cs`.
- **PWA Client & UI:** `pwa/src/lib/api/generated/`, `pwa/src/lib/api/management.ts`, `pwa/src/components/profile/DiscoverySettingsSection.tsx`, `pwa/src/app/(app)/profile/settings/SettingsPageContent.tsx`, `pwa/src/app/(app)/recipes/experience/RecipesToolbarAndSearch.tsx`, `pwa/src/locales/en/common.json`, `pwa/src/locales/fr/common.json`.
- **Tests:** Backend integration/controller tests for `GET /api/management/discovery-status`, frontend unit tests for `DiscoverySettingsSection`, `SettingsPageContent`, and `/recipes` toolbar/filter behavior, plus E2E/visual-a11y verification.

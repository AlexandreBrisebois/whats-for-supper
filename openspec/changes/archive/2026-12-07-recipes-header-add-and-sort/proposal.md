# Proposal

## Why

In `/recipes`, the top header currently surfaces a **GOTO** star toggle (`browse-filter-goto`) even though **GOTO** is already available inside `RecipeFiltersSheet`, while adding a recipe requires leaving `/recipes` (or using Home) and the list defaults to `order=explore` without a user-selectable alphabetical vs. smart sort toggle. Households need direct 1-tap recipe creation from `/recipes` that returns them to `/recipes` once captured, a predictable alphabetical default with a 1-tap toggle to Smart Sort persisted in their profile preferences, and **GOTO** kept in the filter flyout.

## Outcome and Scope

Households on `/recipes` can tap **+ Add** (`recipes-add-capture`, replacing header `GOTO`) to open Capture and return to `/recipes` on completion or cancellation, toggle **Sort** (`recipes-sort-toggle`, directly left of **Filters**) between the **Alphabetical (A–Z)** default (`order=alphabetical`) and **Smart Sort** (`order=explore`) saved in their member profile preferences (`browseSortMode`), and continue filtering by **GOTO** inside `RecipeFiltersSheet` (`mobile-filter-goto`, surfaced via the header **Filters** active count badge), matching `docs/design/visual-language/designs/recipes-ux-suite.svg`.

**Out of scope:**

- Changing the `order=explore` Smart Sort ranking algorithm or `HistoricalInterestService` weights.
- Altering `RecipeDetailSheet` layout, toolbar order (`Cook · GOTO · Share · ••• · Close`), or `Rating → Notes → Ask the Family` order.
- Adding new capture input modes or changing Capture's return destination when entered from Home (`/home` / `/`).
- Adding an extra `Sort` setting control on `/profile`; the `/recipes` header toggle is the primary UI control that persists `browseSortMode` to the member's profile.

## What Changes

- **Replace header `GOTO` with `+ Add` (Capture return loop):**
  - Remove `browse-filter-goto` from `RecipesToolbarAndSearch.tsx` while keeping `mobile-filter-goto` (`gotoOnly`) inside `RecipeFiltersSheet` and `?gotoOnly=true` URL support.
  - Add `recipes-add-capture` (`48 × 48 CSS px` Hearth primary `#B85542` / AAA `#7B3829` circle with `Plus` icon) in the right cluster, navigating to `/capture?returnTo=/recipes`.
  - Support validated same-origin `returnTo` on `/capture` (`CapturePage`, `CaptureWithPdf`, `useMinimalCaptureController`) so saving or cancelling returns to `/recipes` when entered from `/recipes`, while preserving `/home` (`ROUTES.HOME`) as the default return route.
- **Add `Sort` toggle left of `Filters` with Profile persistence:**
  - Insert `recipes-sort-toggle` (`48 × 48 CSS px`, `aria-pressed`) directly left of `mobile-filters-button`.
  - Default to **Alphabetical (A–Z)** (`ArrowDownAZ`, `browseSortMode: 'alphabetical'`), requesting `GET /api/recipes?order=alphabetical`.
  - Toggling switches the whole recipes list between Alphabetical (`order=alphabetical`) and Smart Sort (`Sparkles`, Garden tonal `#F1F3EB` / `#C7CFB0` / `#4E6E52`, `order=explore`), persisting `browseSortMode` to the selected `FamilyMember` via `PUT /api/family/{id}/preferences`.
- **Demo Capture & Recovery Snapshot parity:**
  - Preserve `browse_sort_mode` in `family_members` (`"restore"` disposition) and `ManagementMemberRecoveryService`, and keep any `family_settings` preference keys explicitly declared in `RecoverySnapshotService.Demo.cs` (`NormalizeDemoRows`) and `RecoverySnapshotService.Restore.cs` (`allowedDemoSettings`).
- **Responsive layout & Era 3 accessibility:**
  - Preserve single-row header on `390px+` viewports and clean 2-row grouped cluster wrap at `320px` (Row 1: `Search + Sort + Filters`; Row 2: `+ Add + Stack/List + Recycle Bin`) with zero horizontal overflow, `>= 48 × 48 CSS px` targets, EN/FR labels, and Standard AA / High Contrast AAA compliance.

## Capabilities

### New Capabilities

<!-- None: all behaviors belong to existing `recipe-library`, `member-preferences`, `recipe-capture`, and `demo-household` capabilities. -->

### Modified Capabilities

- `recipe-library`: Add `order=alphabetical` support to `GET /api/recipes`, update library list/stack requests to follow the selected member's `browseSortMode` (`alphabetical` default vs `explore`), replace header `GOTO` with `+ Add` (`recipes-add-capture`), and add the `Sort` toggle left of `Filters`.
- `member-preferences`: Persist and resolve `browseSortMode` (`alphabetical` | `smart`, default `alphabetical`) on `FamilyMember` preferences, `PUT /api/family/{id}/preferences`, `GET /api/family`, and `GET /api/bootstrap`.
- `recipe-capture`: Support validated same-origin `returnTo` query parameter on `/capture` so capture completion and cancellation return to `/recipes` when entered from `/recipes`.
- `demo-household`: Preserve member preference fields (`browse_sort_mode`) in `family_members` and enforce declared preference key ownership across demo capture and restore.

## Impact

- **OpenAPI & Generated Client:** `specs/openapi/paths/recipes.yaml`, `specs/openapi/paths/family.yaml`, `specs/openapi/schemas/bootstrap.yaml`, `specs/openapi.yaml`, `pwa/src/lib/api/generated/`.
- **Backend API, EF Core & Demo/Recovery:** `api/src/RecipeApi/Controllers/RecipeController.cs`, `api/src/RecipeApi/Services/Recipes/RecipeQueryService.cs`, `api/src/RecipeApi/Models/FamilyMember.cs`, `api/src/RecipeApi/Dto/FamilyMemberDto.cs`, `api/src/RecipeApi/Dto/UpdateFamilyMemberPreferencesDto.cs`, `api/src/RecipeApi/Controllers/FamilyController.cs`, `api/src/RecipeApi/Services/FamilyService.cs`, `api/src/RecipeApi/Services/BootstrapService.cs`, `api/src/RecipeApi/Data/RecipeDbContext.cs`, EF migration, `api/src/RecipeApi/Services/Management/ManagementMemberRecoveryService.cs`, `api/src/RecipeApi/Services/RecoverySnapshotService.Demo.cs`, `api/src/RecipeApi/Services/RecoverySnapshotService.Restore.cs`.
- **PWA UI, State & Locales:** `pwa/src/app/(app)/recipes/RecipesExperience.tsx`, `pwa/src/app/(app)/recipes/experience/*`, `pwa/src/store/familyStore.ts`, `pwa/src/app/(app)/capture/page.tsx`, `pwa/src/components/capture/CaptureWithPdf.tsx`, `pwa/src/components/capture/minimal/useMinimalCaptureController.ts`, `pwa/src/locales/en/recipes.json`, `pwa/src/locales/fr/recipes.json`.
- **Verification & Mocks:** `pwa/e2e/mock-api/routes/family.ts`, `pwa/e2e/mock-api/routes/recipes.ts`, API unit/integration tests, Vitest suites, `visual-contract.test.ts`, Playwright `unified-recipes.spec.ts`, and `assertCookbookVisualA11y`.

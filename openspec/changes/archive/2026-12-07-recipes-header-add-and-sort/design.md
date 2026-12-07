# Design

## Context and Existing Ownership

This change aligns the `/recipes` header, sort persistence, capture return loop, and demo/recovery preference keys with `docs/design/visual-language/designs/recipes-ux-suite.svg`:

- **Recipes toolbar & browse state:** `pwa/src/app/(app)/recipes/experience/RecipesToolbarAndSearch.tsx` currently renders `Search`, `Filters`, `GOTO` (`browse-filter-goto`), `Stack/List`, and `Recycle Bin`. `useRecipesBrowseCollection.ts` (`useBrowseViewModeState`) reads and optimistically overrides `browseViewMode` from `useFamilyStore`, while `useRecipesBrowsePagination.ts` always requests `order: GetOrderQueryParameterTypeObject.Explore` (`'explore'`).
- **Recipe listing API:** `api/src/RecipeApi/Controllers/RecipeController.cs` and `api/src/RecipeApi/Services/Recipes/RecipeQueryService.cs` accept `order=explore` (and reject other non-null values with `400`).
- **Member preferences:** `api/src/RecipeApi/Models/FamilyMember.cs`, `FamilyMemberDto.cs`, `UpdateFamilyMemberPreferencesDto.cs`, `FamilyController.cs`, `FamilyService.cs`, `BootstrapService.cs`, and `pwa/src/store/familyStore.ts` persist `browseViewMode`, `preferredLanguage`, `cookingViewMode`, and `contrastMode`.
- **Capture navigation:** `pwa/src/app/(app)/capture/page.tsx`, `pwa/src/components/capture/CaptureWithPdf.tsx`, and `pwa/src/components/capture/minimal/useMinimalCaptureController.ts` currently hardcode `router.push(ROUTES.HOME as any)` on save and cancel.
- **Demo capture & recovery:** `api/src/RecipeApi/Services/RecoverySnapshotService.Demo.cs` (`CurrentDemoDispositions`, `NormalizeDemoRows`), `RecoverySnapshotService.Restore.cs` (`allowedDemoSettings`), and `api/src/RecipeApi/Services/Management/ManagementMemberRecoveryService.cs` govern member and settings snapshot fidelity.

## Decisions and Tradeoffs

1. **Store `browseSortMode` on `FamilyMember` (same pattern as `browseViewMode`):**
   - _Choice:_ Add `BrowseSortMode` (`"alphabetical"` default | `"smart"`) to `FamilyMember`, `FamilyMemberDto`, `UpdateFamilyMemberPreferencesDto`, `BootstrapService`, and `RecipeDbContext` (EF migration), rather than adding a new `family_settings` key.
   - _Rationale:_ Sort preference is per-member (matching `browseViewMode`), automatically participates in `family_members` `"restore"` demo capture/restore, and avoids adding a global `family_settings` key. `ManagementMemberRecoveryService.cs` will also copy `BrowseSortMode` when recovering members.
2. **Add `order=alphabetical` to `GET /api/recipes`:**
   - _Choice:_ Support `order=alphabetical` in `RecipeQueryService` (`OrderBy(r => (r.Name ?? string.Empty).ToLower()).ThenBy(r => r.Id)` or EF `EF.Functions.ILike`/case-insensitive collation order) and allow `"alphabetical"` alongside `"explore"` in `RecipeController`.
   - _Rationale:_ Keeps alphabetical sorting server-side across pagination pages (`list` and `stack`) without requiring `historyGeneration` tokens.
3. **Header layout & `320px` reflow:**
   - _Choice:_ Group `[Search, Sort, Filters]` in the left cluster (`mr-auto flex items-center gap-1`) and `[+ Add, Stack/List, Recycle Bin]` in the right cluster (`flex items-center gap-1`) inside `flex-wrap`.
   - _Rationale:_ Fits on a single row at `390px+` (`358px <= 378px`) and wraps cleanly into two balanced clusters at `320px` (`152px` Row 1, `202px` Row 2) with zero orphan buttons and all 6 targets `>= 48 × 48 CSS px`.
4. **Validated same-origin `returnTo` on `/capture`:**
   - _Choice:_ Parse `returnTo` in `CapturePage` / `useMinimalCaptureController` via a small pure helper (`resolveSafeReturnTo(raw)`) requiring a leading `/` and rejecting `//` or protocol schemes, defaulting to `ROUTES.HOME`.
   - _Rationale:_ Prevents open-redirect bugs while ensuring all 4 capture completion paths (photo, URL, describe, bundle) and Cancel return to `/recipes` when entered via `+ Add`.

## First Observable Slice

1. Update OpenAPI (`specs/openapi/paths/recipes.yaml`, `specs/openapi/paths/family.yaml`, `specs/openapi/schemas/bootstrap.yaml`, `specs/openapi.yaml`) and regenerate the Kiota client (`pwa/src/lib/api/generated/`).
2. Add `BrowseSortMode` to `FamilyMember` + EF migration + `FamilyService` + `RecipeQueryService` (`order=alphabetical`), verified by API unit/integration tests.
3. Wire `useBrowseSortModeState` + `RecipesToolbarAndSearch` (`+ Add` + `Sort` left of `Filters`, `GOTO` removed from header) + `useMinimalCaptureController` (`returnTo`), verified by Vitest and Playwright (`unified-recipes.spec.ts` + `assertCookbookVisualA11y`).

## State, Concurrency and Recovery

- **Optimistic sort toggle:** Mirror `useBrowseViewModeState` with a member-scoped override (`{ memberId, mode }`) so toggling `Sort` immediately updates UI state and restarts page-1 fetching while `updateMemberPreferences` persists in the background. Switching members clears stale overrides and adopts the new member's saved `browseSortMode`.
- **Pagination reset:** Changing `browseSortMode` cancels/supersedes in-flight `useRecipesBrowsePagination` requests via `generationRef` and resets to page 1.
- **Capture return:** When returning to `/recipes` after capture, `useRecipesBrowseCollection` fetches fresh page-1 results so newly ready recipes appear in the active sort order.

## Compatibility, Rollout and Reversal

- **Backwards compatibility:** `GET /api/recipes` with omitted `order` retains existing default (`CreatedAt DESC`) for any external callers; `/recipes` explicitly sends `order=alphabetical` or `order=explore`. `FamilyMember.BrowseSortMode` defaults to `"alphabetical"` in EF Core and PostgreSQL so existing rows migrate without downtime.

## User Experience

- **Visual & Accessibility (Era 3):**
  - `+ Add` (`recipes-add-capture`): `bg-hearth-fill text-cream-100` (`#B85542` AA / `#7B3829` AAA), `Plus` icon, `aria-label` `"Add recipe"` / `"Ajouter une recette"`.
  - `Sort` (`recipes-sort-toggle`): `aria-pressed={browseSortMode === 'smart'}`; inactive A–Z uses `bg-white border-chrome-line text-ink-muted` + `ArrowDownAZ`; active Smart Sort uses `bg-sage-50 border-garden-line text-garden-ink` + `Sparkles` (icon morph + tonal border/fill, never color alone).
  - Focus: `focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body`.
  - Touch targets: all 6 header buttons `h-12 w-12` (`>= 48 × 48 CSS px`).

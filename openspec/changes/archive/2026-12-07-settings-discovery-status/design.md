# Design

## Context and Existing Ownership

- **Persisted Discovery & Cooldown State:** `api/src/RecipeApi/Models/Recipe.cs` stores `IsDiscoverable` (`is_discoverable`) and `CookedSuppressed` (`cooked_suppressed`) on ready, undeleted recipes (`IsReady && DeletedAt == null`). Cooldown reconciliation is owned by `recipe-rotation` (`ReconcileRecipeRotationProcessor`); `recipe-discovery` requires that reads do not recompute cooked cooldown.
- **Settings Status Pattern:** `api/src/RecipeApi/Controllers/ManagementController.cs` exposes `GET /api/management/search-status` (`specs/openapi/paths/management.yaml`) consumed by `pwa/src/lib/api/management.ts` and `pwa/src/components/profile/SearchIndexSection.tsx`.
- **Settings Page & Flyout Pattern:** `pwa/src/app/(app)/profile/settings/SettingsPageContent.tsx` renders settings cards in order (`FamilyManagement`, `UsualPortionsSection`, `QuickVotesSettingsSection`, `PassThePhoneSettingsSection`, `SearchIndexSection`, `FailedCapturesSection`, `PreviewFeaturesSection`). `QuickVotesSettingsSection.tsx` and `PassThePhoneSettingsSection.tsx` implement the shared `How it works` / `Hide details` disclosure pattern (`border-t border-chrome-line`, `text-garden-ink`, `ChevronDown` rotating `180deg`, `bg-cream` `border-chrome-line` body with bold `ink-body` lead, `ink-muted` body, and `text-garden-ink` closing line).
- **Discovery-Filtered Recipes Route:** `pwa/src/app/(app)/recipes/experience/useRecipesSearchController.ts` and `recipesSearchHelpers.ts` already read `discoverableOnly=true` from URL `searchParams` on `/recipes`, and `pwa/src/components/recipes/RecipeFiltersSheet.tsx` already exposes `discoverableOnly` as a Search filter. `pwa/src/app/(app)/recipes/experience/RecipesToolbarAndSearch.tsx` currently also renders a separate top-toolbar `stack-toggle-discoverable` button.
- **Visual Spec:** `docs/design/visual-language/designs/settings-portions-and-reindex-suite.svg` defines the Era 3 layout, tokens, French 320px reflow, and High Contrast AAA contrast pairs.

## Decisions and Tradeoffs

1. **Dedicated `GET /api/management/discovery-status` endpoint vs. extending `search-status`:**
   - **Decision:** Add `GET /api/management/discovery-status` returning `{ inDiscoveryCount, inCooldownCount }` in `ManagementController.cs`.
   - **Why:** Keeps `SearchIndexSection` and `DiscoverySettingsSection` decoupled, avoids coupling search index health queries to rotation state, and allows independent loading/retry if one request fails.
2. **Read-only status vs. navigation button visual separation:**
   - **Decision:** Keep `bg-sage-50` (`#F1F3EB`) + `border-garden-line` (`#C7CFB0`) + `text-garden-ink` (`#4E6E52`) for the **In discovery** status tile (matching the status box pattern in `SearchIndexSection`), pair it with a neutral `charcoal-50` (`#FAF8F5`) + `border-chrome-line` (`#E5DFD7`) tile for **In cooldown**, and style **View discovery recipes** as a solid `bg-garden-fill` (`#4E6E52` AA / `#324D36` AAA) button with `text-cream-100` (`#FDFCF0`).
   - **Why:** Prevents the static **In discovery** tile from looking clickable while avoiding Hearth red (`bg-hearth-fill`) on a non-mutating navigation action.
3. **Zero-repetition copy:**
   - **Decision:** Omit duplicate count summaries from the card heading (`Discovery`) and rely on the two status tiles + collapsed **How it works** flyout (`docs/user-guide.md`) for explanation.
4. **Remove top-toolbar Discovery toggle on `/recipes`:**
   - **Decision:** Remove `stack-toggle-discoverable` from `RecipesToolbarAndSearch.tsx` while keeping `discoverableOnly` in `RecipeFiltersSheet.tsx` and URL initialization (`/recipes?discoverableOnly=true`) in `useRecipesSearchController.ts`.
   - **Why:** Reduces top-toolbar clutter on `/recipes` now that Discovery status/entry lives in Settings and Discovery filtering remains available in Search Filters.

## First Observable Slice

1. Add `GET /api/management/discovery-status` to `specs/openapi/paths/management.yaml`, `specs/openapi/schemas/management.yaml`, bundle `specs/openapi.yaml`, and implement the EF `CountAsync` query in `ManagementController.cs`.
2. Regenerate the TypeScript API client (`pwa/src/lib/api/generated/`) and add `getDiscoveryStatus()` in `pwa/src/lib/api/management.ts`.
3. Implement `DiscoverySettingsSection.tsx`, mount it in `SettingsPageContent.tsx` strictly below `SearchIndexSection`, and add EN/FR translations.
4. Exercise the full slice via backend controller tests, frontend unit tests, and `/profile/settings` visual/a11y checks.

## User Experience

- **Loading & Error:** Shows a polite `role="status"` loading line while fetching, and an inline `bg-terracotta-50 border-hearth-line text-hearth-ink` alert (`role="alert"`) with a retry `<Button>` on failure.
- **Touch & Focus:** **View discovery recipes** and **How it works** both meet `>= 48 x 48 CSS px` (`min-h-12`) with `focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body`.
- **Dual-Mode & Reflow:** Uses semantic `--role-*` tokens (`bg-sage-50`, `border-garden-line`, `text-garden-ink`, `bg-garden-fill`, `border-chrome-line`, `text-ink-body`, `text-ink-muted`) so Standard AA and High Contrast AAA (`data-contrast="high"`) pass without overrides, and wraps cleanly at `320 px` in both EN and FR.

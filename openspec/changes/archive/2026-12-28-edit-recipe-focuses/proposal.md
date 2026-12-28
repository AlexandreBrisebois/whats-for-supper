# Proposal

## Why

**Household priority tier:** `P1 Should-Have`

Now that non-AI Focus filters (`beef`, `poultry`, `pork`, `fish`, `pasta`) read persisted `recipes.focuses` and indexed `search_metadata.focuses`, households still have no UI to view or correct a recipe's Focus classification when AI or the deterministic fallback gets a nuanced dish wrong (for example, a French homonym, a fusion dish, or a recipe classified as `null` on a non-AI instance).

**North Star household payoff:** Household members can correct a recipe's Focus tags directly inside **Edit** mode so Focus filtering stays trustworthy without waiting for AI reprocessing or editing database rows.

## Outcome and Scope

### Observable Outcome
- `GET /api/recipes/{id}` (and `RecipeDto`) returns the recipe's persisted `focuses` (`string[] | null` containing canonical IDs from `["beef", "poultry", "pork", "fish", "pasta"]`).
- `PATCH /api/recipes/{id}` (`UpdateRecipeDto`) accepts optional `focuses`:
  - omitted or `null`: preserves stored `recipes.focuses` unchanged.
  - `[]`: persists explicit empty array `[]` (marking the recipe as having no built-in focuses so deterministic fallback does not override it).
  - non-empty array: normalizes strictly to canonical built-in IDs via `RecipeFocusClassifier.NormalizeFocuses`, enforces `isVegetarian == true` excluding `beef`/`poultry`/`pork`/`fish` while allowing `pasta`, and rejects unknown IDs with HTTP 400.
- Saving `focuses` syncs `recipe.info` (`RecipeInfoSyncService`) and updates `recipe_search_documents.search_metadata.focuses` immediately in place **without** changing `source_fingerprint` or invalidating compatible vector embeddings (`embedding_status = "ready"` stays `ready`).
- `RecipeDetailSheet` edit mode renders a **Focus** chip multi-select section (`Beef`/`Bœuf`, `Poultry`/`Volaille`, `Pork`/`Porc`, `Fish`/`Poisson`, `Pasta`/`Pâtes`) with `>= 48px` touch targets, `aria-pressed` toggles, full EN/FR copy, dirty-draft/reconciliation tracking, and a vegetarian guard that clears/disables meat and fish chips when Vegetarian is toggled on.

### Explicit Deferrals
- **Displaying Focus tags on recipe reading views or cards:** Deferred; this change is strictly about editing Focus tags in `RecipeDetailSheet` edit mode.
- **Custom user-defined Focus tags:** Deferred; editing is scoped to the five built-in canonical IDs (`beef`, `poultry`, `pork`, `fish`, `pasta`).
- **Auto-triggering AI re-embedding on Focus edits:** Explicitly excluded; Focus tags sit outside `source_fingerprint` so embeddings remain valid.

## What Changes

- **OpenAPI & generated client (`specs/openapi/schemas/recipes.yaml`, `specs/openapi/schemas/schedule.yaml`):** Expose nullable `focuses` (`string[] | null`, enum `[beef, poultry, pork, fish, pasta]`) on `RecipeDto` and `UpdateRecipeDto`; regenerate Kiota client and update stateful E2E mocks (`pwa/e2e/mock-api/`).
- **Backend mapping & mutation (`RecipeDto.cs`, `UpdateRecipeDto.cs`, `RecipeMapper.cs`, `RecipeMutationService.cs`):** Map `Focuses` on read; validate/normalize `Focuses` on `PATCH /api/recipes/{id}` (distinguishing omitted/`null` from explicit `[]` and enforcing the `isVegetarian` guard); sync `recipe.info`; and refresh `recipe_search_documents.search_metadata` in place without invalidating compatible embeddings when only `focuses` changed.
- **PWA recipe editor (`RecipeEditorMetadataFields.tsx`, `useRecipeInlineEditor.ts`, `editor-draft.ts`, `RecipeDetailSheet.tsx`, EN/FR locales):** Add the **Focus** chip multi-select group with vegetarian guard, localized labels and helper copy, dirty-draft/reconciliation tracking, and `PATCH` payload submission.

## Capabilities

### New Capabilities

- None.

### Modified Capabilities

- `recipe-editing`: Add `focuses` to the initialized detail-edit draft, submit normalized `focuses` in `PATCH /api/recipes/{id}`, distinguish omitted/`null` from explicit `[]`, reject unknown IDs, enforce the vegetarian guard, and refresh `search_metadata.focuses` in place without invalidating ready embeddings.

## Impact

- **Contracts & generated client:** `specs/openapi/schemas/recipes.yaml`, `specs/openapi/schemas/schedule.yaml`, `specs/openapi.yaml`, `pwa/src/lib/api/generated/`.
- **Backend:** `api/src/RecipeApi/Dto/RecipeDto.cs`, `api/src/RecipeApi/Dto/UpdateRecipeDto.cs`, `api/src/RecipeApi/Services/Recipes/RecipeMapper.cs`, `api/src/RecipeApi/Services/Recipes/RecipeMutationService.cs`.
- **Frontend & locales:** `pwa/src/components/recipes/detail/RecipeEditorMetadataFields.tsx`, `pwa/src/components/recipes/detail/useRecipeInlineEditor.ts`, `pwa/src/lib/recipes/editor-draft.ts`, `pwa/src/components/recipes/RecipeDetailSheet.tsx`, `pwa/src/locales/en/recipes.json`, `pwa/src/locales/fr/recipes.json`.
- **Stateful mocks & tests:** `pwa/e2e/mock-api/routes/recipes/crud.ts`, `pwa/src/testing/builders/recipes.ts`, backend unit/PostgreSQL integration tests, Vitest editor tests, and Playwright E2E coverage.

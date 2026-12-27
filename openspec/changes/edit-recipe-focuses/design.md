# Design

## Context and Existing Ownership

### Observed Seams
- **OpenAPI & DTOs:**
  - `specs/openapi/schemas/recipes.yaml` defines `RecipeDto` (currently has `cuisineType`, `mealTypes`, `isVegetarian`, no `focuses`).
  - `specs/openapi/schemas/schedule.yaml` defines `UpdateRecipeDto` (currently has `cuisineType`, `mealTypes`, `isVegetarian`, no `focuses`).
  - `api/src/RecipeApi/Dto/RecipeDto.cs` and `api/src/RecipeApi/Dto/UpdateRecipeDto.cs` mirror those schemas.
- **Mapping & mutation:**
  - `api/src/RecipeApi/Services/Recipes/RecipeMapper.cs` maps `Recipe` -> `RecipeDto` (does not yet map `Focuses`).
  - `api/src/RecipeApi/Services/Recipes/RecipeMutationService.cs` handles `PATCH /api/recipes/{id}` (`UpdateRecipeDto`), updates `Recipe`, checks `searchRelevantChanged`, marks `RecipeSearchDocument` pending + triggers `index-recipe-search`, and syncs `recipe.info` in `SynchronizeDetailMetadata`.
  - `api/src/RecipeApi/Services/Search/RecipeFocusClassifier.cs` already owns canonical built-in focus constants (`BuiltInFocuses`), `IsBuiltInFocus`, `NormalizeFocuses(values, isVegetarian)`, and `Classify(recipe)`.
- **Frontend editor:**
  - `pwa/src/components/recipes/detail/RecipeEditorMetadataFields.tsx` renders Name, Cuisine, Time, Meal type pills (`min-h-12`, `aria-pressed`), Vegetarian toggle (`data-testid="recipe-edit-vegetarian-toggle"`), and Description.
  - `pwa/src/components/recipes/detail/useRecipeInlineEditor.ts` manages `draftMealTypes`, `draftIsVegetarian`, and submits `PATCH /api/recipes/{id}` via `updateRecipe`.
  - `pwa/src/lib/recipes/editor-draft.ts` owns `EditorFields`, `editorBaseline`, and `reconcileEditorDraft` for dirty/conflict tracking.
  - `pwa/src/components/recipes/RecipeDetailSheet.tsx` wires `editor` state into `RecipeEditorMetadataFields`.

## Decisions and Tradeoffs

### Decision 1: Partial-update semantics on `PATCH /api/recipes/{id}`
- **Option A (Selected):** Add nullable `string[]? Focuses` to `UpdateRecipeDto`.
  - Omitted or `null` -> preserve existing `recipe.Focuses`.
  - `[]` -> persist explicit empty array `[]` (so `RecipeFocusClassifier.Classify` returns `[]` instead of falling back to keyword heuristics).
  - Non-empty array -> validate every entry against `RecipeFocusClassifier.IsBuiltInFocus` (reject unknown IDs with `ArgumentException` -> HTTP 400), then normalize/dedupe/sort and enforce `isVegetarian == true` exclusion via `RecipeFocusClassifier.NormalizeFocuses`.
- **Option B (Rejected):** Silently drop unknown strings on user edits.
  - *Cons:* Hides API misuse; explicit 400 on unknown IDs keeps the write contract strict while AI/batch paths remain tolerant.

**Strong Recommendation:** Option A — matches existing `UpdateRecipeDto` nullable-patch semantics and gives households an explicit override for "no focus" (`[]`).

### Decision 2: Focus-only edit refreshes `search_metadata` in place without re-embedding
- Because `focuses` is excluded from `source_fingerprint` (established in `fix-non-ai-focus-filters`), `RecipeMutationService` keeps `focuses` **out** of `searchRelevantChanged`.
- When `dto.Focuses is not null` (or `dto.IsVegetarian.HasValue` changes effective focuses):
  - Rebuild `content = new RecipeSearchDocumentBuilder().Build(recipe)`.
  - If `sidecar` exists in `recipe_search_documents`, update `sidecar.SearchMetadata = content.SearchMetadata` in place **without** changing `sidecar.SourceFingerprint`, `sidecar.IndexStatus`, or `sidecar.EmbeddingStatus`.
  - Sync `info.Focuses = recipe.Focuses` inside `SynchronizeDetailMetadata` (or `RecipeInfoSyncService`).
  - Do not trigger `index-recipe-search` when only `focuses` changed.

### Decision 3: Structured recipe revision guard
- Note: `RecipeMutationService` rejects `dto.HasStructuredContent || dto.Ingredients is not null || dto.RecipeInstructions is not null || (recipe.StructuredContent is not null && dto.HasServings)` with `RecipeContentConflictException`. `Focuses` is a recipe-level metadata fact like `CuisineType`, `MealTypes`, and `IsVegetarian`, so it works uniformly on both legacy and structured v3 recipes.

### Decision 4: UI behavior & dirty-draft tracking
- In `RecipeEditorMetadataFields.tsx`, render a **Focus** chip multi-select group directly alongside Meal types and Vegetarian, reusing the exact pill classes (`min-h-12`, `rounded-full`, `aria-pressed`, `bg-garden-fill text-white` when selected).
- Track `draftFocuses: FocusTag[]` in `useRecipeInlineEditor.ts` and `EditorFields` / `editorBaseline` / `reconcileEditorDraft` in `editor-draft.ts`.
- Only include `focuses` in the `PATCH` payload when the draft differs from `recipe.focuses` (or when `recipe.focuses` is already non-null and the user explicitly edited it), so saving unrelated fields on an unclassified recipe (`focuses: null`) does not prematurely freeze it as `[]`.
- When Vegetarian is toggled ON in the editor, immediately strip `beef`, `poultry`, `pork`, and `fish` from `draftFocuses` and disable those 4 chips while keeping `pasta` enabled.
- Add EN/FR locale keys under `recipes.focus*` in `pwa/src/locales/en/recipes.json` and `pwa/src/locales/fr/recipes.json`.

## First Observable Slice

1. **Contract + Backend round-trip:**
   - Update OpenAPI partials -> `task gen:client` -> add `Focuses` to `RecipeDto`, `UpdateRecipeDto`, `RecipeMapper`, and `RecipeMutationService`.
   - Send `PATCH /api/recipes/{id}` with `{"focuses": ["pork"]}` on a ready recipe with `embedding_status = "ready"` -> verify `GET /api/recipes/{id}` returns `focuses: ["pork"]`, `recipe.info` has `focuses: ["pork"]`, `search_metadata.focuses` is `["pork"]`, `embedding_status` remains `"ready"`, and non-AI Focus search returns the recipe under `pork` only.
2. **PWA Editor + E2E:**
   - Edit a recipe in `RecipeDetailSheet`, toggle Focus chips (including Vegetarian guard), save, reload, and verify persistence and Focus search filtering.

## Persistence and Side Effects

- **Authoritative source of truth:** `recipes.focuses` (`text[]`, nullable), mirrored into `recipe.info` and projected into `recipe_search_documents.search_metadata -> 'focuses'`.
- **No schema migration required:** `recipes.focuses` already exists from `fix-non-ai-focus-filters`.

## Compatibility, Rollout and Reversal

- **Backwards compatible:** `focuses` is optional/nullable on both `RecipeDto` and `UpdateRecipeDto`. Existing clients omitting `focuses` on `PATCH` preserve stored values unchanged.
- **No database migration or backfill needed** for this change.
- **Reversal:** Reverting the code removes the UI controls and API property; persisted `recipes.focuses` data remains intact and valid.

## Risks and Deferrable Questions

- **Risk: Accidental conversion of `null` (unclassified) to `[]` (explicitly no focus) when editing unrelated fields.**
  - *Mitigation:* Send `focuses` in `PATCH` only when the user actually changed the Focus selection relative to the loaded `recipe.focuses ?? []`.

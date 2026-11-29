# Proposal

## Why

When a household cook types multiple ingredients they have on hand (for example, `spinach, feta, eggs`) into the existing search box, `RecipeLexicalSearchRepository` matches any single term (`OR`) and ranks candidates by a single `word_similarity(@query, d.document_text)` score against the whole query phrase, while `RecipeSearchService` merges lexical and semantic scores without counting how many queried ingredients a recipe actually contains. As a result, a recipe that mentions one term in its title can outrank a recipe that uses all three ingredients, and plural or accent differences (such as `eggs` vs. `1 large egg`, or `epinards` vs. `épinards`) can miss or under-score ingredient matches.

## Outcome and Scope

Explicit typed multi-term searches on `POST /api/recipes/search` automatically rank recipes with higher ingredient overlap (`3/3` > `2/3` > `1/3`) above lower-overlap matches, while preserving strong title matches, keeping partial matches visible lower in the list, and incurring zero UI, OpenAPI contract, database schema, or extra AI/embedding cost.

### In Scope

- Multi-term explicit typed query scoring in `api/src/RecipeApi/Services/RecipeSearchService.cs` and lexical candidate retrieval in `api/src/RecipeApi/Services/RecipeLexicalSearchRepository.cs` using existing published recipe ingredients (`Recipe.Ingredients` / `search_metadata.ingredients`).
- Accent-folded token matching, EN/FR connector-word filtering (for example, `and`, `with`, `et`, `avec`, `de`), and light singular/plural tolerance (`egg` ↔ `eggs`, `tomato` ↔ `tomatoes`) during ingredient-overlap evaluation and lexical candidate matching.
- Overlap-weighted scoring in both lexical-only/fallback and hybrid retrieval paths (plus parity in the in-memory test path).

### Out of Scope / Exclusions

- **Zero UI changes:** Keep the existing search bar, placeholder hint (`Try 'Chicken' or 'Quick'…` / `Ex. 'Poulet' ou 'Rapide'…`), toolbar controls, and compact result cards unchanged; add no dedicated fridge mode, chips, or matched-ingredient badges.
- **Zero OpenAPI / DTO changes:** Keep `RecipeSearchRequestDto` and `RecipeSearchResultDto` unchanged.
- **Zero database schema changes:** Reuse `recipes` and `recipe_search_documents` (`document_text` and `search_metadata`) with no new tables, columns, or migrations.
- **Zero extra AI/embedding cost:** Do not add LLM calls, extra embedding calls, or pantry inventory tracking.
- **Unchanged search modes:** Single-term queries, concept-only (`Focus`) searches, filter-only Explicit requests, Discovery browse, Find Similar, continuation snapshot immutability, and non-personalization rules remain unchanged.

No consequential unresolved decisions remain.

## What Changes

- Explicit typed queries with two or more meaningful non-connector terms gain ingredient-overlap scoring against each candidate's stored ingredients so full-overlap matches (`N/N`) outrank partial-overlap matches (`(N-1)/N` > `1/N`) while keeping partial matches in results.
- Strong or exact recipe-name matches remain competitive so ordinary multi-word title searches (such as `"chicken soup"`) continue to surface the named dish first.
- Lexical candidate retrieval and ingredient-overlap scoring normalize accents, filter EN/FR connector words, and tolerate simple singular/plural inflections when matching queried terms against ingredients.

## Capabilities

### New Capabilities

<!-- None: this behavior extends the existing recipe-search capability. -->

### Modified Capabilities

- `recipe-search`: Add requirement and scenarios for automatic ingredient-overlap ranking and normalized multi-term ingredient matching on explicit typed searches without altering UI, API contract, or existing single-term/non-typed search modes.

## Impact

- **Backend search services:** `api/src/RecipeApi/Services/RecipeSearchService.cs`, `api/src/RecipeApi/Services/RecipeLexicalSearchRepository.cs`, plus a new pure scoring helper under `api/src/RecipeApi/Services/`.
- **Tests:** Unit tests and PostgreSQL integration tests under `api/src/RecipeApi.Tests/` (`RecipeLexicalSearchPostgresTests.cs`, `HybridRecipeSearchBaselinePostgresTests.cs`, and new unit tests).
- **Contracts, database, and PWA:** Unaffected (`specs/openapi.yaml`, `api/database/schema.sql`, `pwa/`, and `pwa/e2e/mock-api.ts` require no changes).

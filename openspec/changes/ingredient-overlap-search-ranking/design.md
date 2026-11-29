# Design

## Context and Existing Ownership

Refer to `proposal.md` for scope and `specs/recipe-search/spec.md` for observable requirements.

In the current codebase:

- **Document indexing (`api/src/RecipeApi/Services/RecipeSearchDocumentBuilder.cs`):** `Build(Recipe)` already parses `recipe.Ingredients` via `ReadIngredients`, normalizes each ingredient (`FormKC`, trimmed, lowercased), and writes them both into `recipe_search_documents.document_text` (`Ingredients: ...`) and `recipe_search_documents.search_metadata` (`ingredients` JSON array). Note: `FormKC` preserves Unicode accents (for example, `épinards`).
- **Lexical retrieval (`api/src/RecipeApi/Services/RecipeLexicalSearchRepository.cs`):** Splits the query on `[\p{L}\p{N}]+` and executes PostgreSQL `ILIKE` predicates (`phrase` OR `term0` OR `term1` ...) against `d.document_text`, ordered by `word_similarity(@query, d.document_text) DESC, d.recipe_id` with `LIMIT @candidateLimit` (`50`).
- **Search orchestration & fusion (`api/src/RecipeApi/Services/RecipeSearchService.cs`):**
  - `SearchAsync` runs `GetLexicalCandidatesAsync` (using `RecipeLexicalSearchRepository` on PostgreSQL, or `BuildInMemoryTestCandidates` when relational DB is absent in non-Postgres tests), optionally runs `VectorSearchAsync` (with a 2000 ms budget, falling back on timeout/error/disabled), merges via `MergeCandidates` (`0.4 * lexical + 0.6 * semantic`), and orders with `OrderStrictCandidates` (`Score DESC`, then `CreatedAt DESC` or `LastCookedDate ASC`, then `Name ASC`).
  - `ScoreComponents` (`IReadOnlyDictionary<string, double>`) is already recorded on `RankedRecipe` for internal diagnostics/baseline verification without altering `RecipeSearchResultDto`.
- **Database schema (`api/database/schema.sql`):** Installs `vector` and `pg_trgm` extensions (not `unaccent`), with a partial GIN trigram index `idx_recipe_search_documents_document_trgm` on `document_text`.

## Decisions and Tradeoffs

1. **Pure scoring & normalization helper (`IngredientOverlapScorer` in `api/src/RecipeApi/Services/`)**
   - **Query parsing (`ExtractQueryTerms`):** Tokenizes `query` on `[\p{L}\p{N}]+`, folds Unicode accents (`FormD` stripping `UnicodeCategory.NonSpacingMark`, then `FormKC` lowercase), removes common EN/FR connector words (`and`, `or`, `with`, `without`, `in`, `on`, `of`, `the`, `a`, `an`, `for`, `et`, `ou`, `avec`, `sans`, `de`, `du`, `des`, `la`, `le`, `les`, `au`, `aux`, `en`, `pour`), and deduplicates meaningful terms.
   - **Activation rule:** Only engages when `searchMode == "explicit"`, `SimilarToRecipeId is null`, `query` is non-blank, and `ExtractQueryTerms(query).Count >= 2`. Single-term queries, concept-only searches, filter-only requests, Discovery browse, and Find Similar are untouched.
   - **Ingredient token matching & light inflections:** Parses each candidate's stored `Recipe.Ingredients` via `RecipeSearchDocumentBuilder.ReadIngredients`, accent-folds and tokenizes each ingredient line, and matches each query term if any ingredient token matches via exact equality or light singular/plural normalization (for example, stripping trailing `-ies` → `-y`, `-es` for sibilants/`-oes`, or trailing `-s` for words of length > 3, applied symmetrically to query term and ingredient token).
   - **Tradeoff vs. full stemmer / LLM parsing:** Using deterministic accent-folding + light plural rules avoids PostgreSQL `tsvector` dictionary configuration complexity and incurs zero AI/embedding cost, while keeping rules symmetric between English and French ingredient lists.

2. **Overlap-weighted scoring with strong title preservation (`RecipeSearchService`)**
   - Compute `overlapRatio = matchedTermCount / (double)queryTerms.Count` (`0.0` to `1.0`).
   - Compute a bounded name-match safeguard (for example, whether the normalized accent-folded query phrase is contained in or matches the recipe's normalized name, or all query terms appear in the recipe's name) so a recipe literally named `Chicken Soup` stays ahead of an incidental two-ingredient match on `"chicken soup"`.
   - Apply the bounded overlap boost during explicit typed scoring (after retrieval/merge and before `OrderStrictCandidates`) in both lexical-only/fallback and hybrid paths, and apply the same helper in `BuildInMemoryTestCandidates` so in-memory API tests stay consistent.
   - **Weighting choice:** Weight `overlapRatio` strongly enough that `3/3` > `2/3` > `1/3` among ingredient-matching candidates (for example, adding `overlapRatio * OverlapWeight` where `OverlapWeight` is chosen relative to normalized `0..1` lexical/hybrid scores so a full match comfortably outranks a 1-term title/description match unless the recipe name itself strongly matches the full query). Record `retrieval.ingredient_overlap.matched`, `retrieval.ingredient_overlap.total`, and `retrieval.ingredient_overlap.boost` in `RankedRecipe.ScoreComponents`.
   - **Tradeoff vs. hard tiering (`matchedCount DESC` first):** Hard tiering would demote `"Chicken Soup"` behind any recipe whose ingredients happen to include `"chicken"` and `"soup"` (e.g., `"chicken stock"` + `"onion soup mix"`). Additive bounded weighting keeps `3/3 > 2/3 > 1/3` reliable for ingredient lists while preserving strong title matches.
   - **Tradeoff vs. strict `AND` filtering:** Retains partial (`1/3`, `2/3`) matches lower in the list rather than returning zero results when no single recipe contains every listed item.

3. **Lexical candidate recall & ranking inside PostgreSQL (`RecipeLexicalSearchRepository`)**
   - **Problem in current SQL:** `RecipeLexicalSearchRepository` filters by `d.document_text ILIKE '%term%'` and orders the `LIMIT 50` candidate window by `word_similarity(@query, d.document_text) DESC`. If a query has `"eggs"` and a recipe has `"1 large egg"`, `ILIKE '%eggs%'` misses the singular form; if a query has `"epinards"` and the document has `"épinards"`, `ILIKE '%epinards%'` misses the accented character because `unaccent` is not installed; and if a collection has >50 recipes matching 1 term, a 3/3 match could be truncated if only `word_similarity` orders the pre-limit SQL.
   - **Approach:**
     - Emit singular/stem variants (and accent-insensitive regex pattern `~*` or accent-expanded character classes when ASCII letters could match accented forms, remaining compatible with `pg_trgm` GIN indexes on `document_text`) for extracted meaningful query terms, and filter out EN/FR connectors from the SQL match predicates so connector words don't pull unrelated recipes into the 50-candidate window.
     - Keep `word_similarity` and add a lightweight SQL term-hit count in the candidate `ORDER BY` when `2+` meaningful terms are present, so multi-term matches are prioritized into the bounded `LexicalCandidateLimit` (`50`) window before C# ingredient-overlap scoring runs.
   - **Tradeoff vs. SQL `jsonb` unnest:** Keeping final ingredient-line overlap scoring in C# (`IngredientOverlapScorer` over `Recipe.Ingredients`) avoids fragile `jsonb` regex/accent SQL without `unaccent` and guarantees identical behavior across PostgreSQL and in-memory test runs.

4. **Testability & Correctness Properties**
   - **Property 1 (Monotonic ingredient overlap):** For an explicit typed query with $N \ge 2$ distinct meaningful terms and candidates with equal base title/vector relevance and no full-query name match, any candidate matching $k_1$ queried ingredients scores strictly higher than any candidate matching $k_2 < k_1$ queried ingredients, and $k_2 \ge 1$ remains included in results.
   - **Property 2 (Connector & inflection invariance):** Adding EN/FR connectors (`et`, `with`, `and`) or swapping simple singular/plural forms (`egg` ↔ `eggs`) or accents (`épinards` ↔ `epinards`) produces the same matched-term count in `IngredientOverlapScorer`.
   - **Property 3 (Mode & personalization isolation):** Single-term queries, concept-only, filter-only, Discovery, Find Similar, continuation snapshots, and household rating/vote non-personalization invariants remain unchanged.

## First Observable Slice

- **Entry point:** `POST /api/recipes/search` with `{ "query": "spinach, feta, eggs" }`.
- **Affected layers:** `RecipeSearchService.SearchAsync` → `RecipeLexicalSearchRepository.SearchAsync` (with optional `RecipeSemanticSearchRepository` hybrid path) → `IngredientOverlapScorer`.
- **Observable result:** Recipes containing all three ingredients rank first (`3/3`), followed by `2/3` and `1/3` partial matches, with no DTO/UI/DB changes.
- **Integration boundary:** Real PostgreSQL + `pg_trgm` database via `RecipeLexicalSearchPostgresTests` (and mocked/fixture embedding provider at the external AI boundary).

## Compatibility, Rollout and Reversal

- **Backwards compatibility:** Request/response schemas (`RecipeSearchRequestDto`, `RecipeSearchResultDto`), continuation cursor format, and database schema are completely unchanged.
- **Reversal:** Fully reversible within `RecipeSearchService`, `RecipeLexicalSearchRepository`, and `IngredientOverlapScorer` without any migration or client release.

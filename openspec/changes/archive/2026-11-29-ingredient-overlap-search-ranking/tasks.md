# Tasks

## 1. Pure Ingredient Overlap Normalization and Scoring

**Outcome and scenarios:** Deterministic query-term extraction (EN/FR connector removal, Unicode accent folding, deduplication) and ingredient-line overlap scoring (including light singular/plural matching and strong recipe-name safeguard) ready for integration into retrieval and ranking (`specs/recipe-search/spec.md` — _French connectors and accents normalize cleanly_, _Singular and plural inflections match_, _Strong recipe-name match remains competitive_).
**Owners and boundaries:** `api/src/RecipeApi/Services/IngredientOverlapScorer.cs` and `api/src/RecipeApi.Tests/Services/IngredientOverlapScorerTests.cs`. Reuses `RecipeSearchDocumentBuilder.ReadIngredients`; no DB, DTO, or external AI dependencies.
**Dependencies and prerequisites:** Settled normalization and weighting decisions in `design.md`.
**Acceptance boundary:** Unit tests exercising representative EN/FR queries, accent folding, singular/plural inflections, and name-preservation inputs via `task test:api -- --filter FullyQualifiedName~IngredientOverlapScorerTests`.

- [x] 1.1 Write failing unit tests in `api/src/RecipeApi.Tests/Services/IngredientOverlapScorerTests.cs` covering multi-term tokenization, EN/FR connector stripping (`and`, `with`, `et`, `avec`, `de`), accent folding (`epinards` ↔ `épinards`), light singular/plural tolerance (`eggs` ↔ `1 large egg`, `tomatoes` ↔ `diced tomato`), monotonic overlap counts (`3/3 > 2/3 > 1/3`), single-term non-activation, and full-query name-match detection; run `task test:api -- --filter FullyQualifiedName~IngredientOverlapScorerTests` and observe expected red failure before implementation.
- [x] 1.2 Implement `api/src/RecipeApi/Services/IngredientOverlapScorer.cs` using `RecipeSearchDocumentBuilder.ReadIngredients`, run `task test:api -- --filter FullyQualifiedName~IngredientOverlapScorerTests` to green, refactor for clarity, and rerun to confirm green.

## 2. Multi-Term Lexical Candidate Recall in PostgreSQL

**Outcome and scenarios:** Bounded PostgreSQL lexical retrieval admits plural, singular, and unaccented/accented ingredient matches without connector-word pollution and prioritizes multi-term matches inside `LexicalCandidateLimit` (`specs/recipe-search/spec.md` — _Higher ingredient overlap outranks lower overlap_, _Works without semantic retrieval_, _French connectors and accents normalize cleanly_, _Singular and plural inflections match_).
**Owners and boundaries:** `api/src/RecipeApi/Services/RecipeLexicalSearchRepository.cs` and `api/src/RecipeApi.Tests/Integration/RecipeLexicalSearchPostgresTests.cs`. Preserves `recipe_search_documents` schema, `pg_trgm` compatibility, and existing `RecipeSearchPredicate` hard filters (`gotoOnly`, `discoverableOnly`, cuisines, meal types, quick, vegetarian, report status).
**Dependencies and prerequisites:** Task 1 (`IngredientOverlapScorer` term extraction/variants); PostgreSQL test runner (`task test:database`, using Docker/ephemeral PostgreSQL or `WFS_TEST_POSTGRES_CONNECTION`).
**Acceptance boundary:** Real PostgreSQL + `pg_trgm` queries in `RecipeLexicalSearchPostgresTests` (no mocked DB).

- [x] 2.1 Add failing PostgreSQL integration tests in `api/src/RecipeApi.Tests/Integration/RecipeLexicalSearchPostgresTests.cs` reproducing missed/truncated multi-term ingredient candidates: (a) singular/plural ingredient recall (`eggs, tomatoes` finding `1 large egg` and `diced tomato`), (b) accent-folded French recall (`epinards et fromage` finding `200g épinards frais` and `fromage feta` without connector noise), and (c) multi-term candidate retention ahead of single-term matches when >50 candidates match one term; run `task test:database -- --filter FullyQualifiedName~RecipeLexicalSearchPostgresTests` and observe red failure.
- [x] 2.2 Update `api/src/RecipeApi/Services/RecipeLexicalSearchRepository.cs` to strip EN/FR connectors from SQL term predicates, include singular/plural and accent-insensitive pattern matching compatible with `pg_trgm` GIN indexing on `d.document_text`, and prioritize multi-term hit counts alongside `word_similarity` in the candidate `ORDER BY` for 2+ term queries; run `task test:database -- --filter FullyQualifiedName~RecipeLexicalSearchPostgresTests` to green and verify existing hard-filter tests (`GotoMembership_AppliesBeforeLexicalAndSemanticCandidateLimits`, `ClockSearch_LexicalAndSemanticUseSuppliedNewRecipeCutoff`) stay green.

## 3. Overlap-Weighted Ranking in Search Orchestration

**Outcome and scenarios:** `POST /api/recipes/search` automatically ranks multi-term explicit typed queries by ingredient overlap (`3/3 > 2/3 > 1/3`) while retaining partial matches below, keeping strong title matches competitive, preserving single-term/concept/filter-only/Discovery/Similar/continuation/non-personalization invariants, and adding zero extra AI/embedding calls (`specs/recipe-search/spec.md` — all scenarios across both added requirements).
**Owners and boundaries:** `api/src/RecipeApi/Services/RecipeSearchService.cs`, `api/src/RecipeApi.Tests/Integration/RecipeLexicalSearchPostgresTests.cs`, and `api/src/RecipeApi.Tests/Integration/HybridRecipeSearchBaselinePostgresTests.cs`. Mock/fixture embedding provider sits strictly at the `IEmbeddingProvider` boundary; no changes to `RecipeSearchRequestDto`, `RecipeSearchResultDto`, `specs/openapi.yaml`, or `pwa/`.
**Dependencies and prerequisites:** Tasks 1 and 2.
**Acceptance boundary:** Real PostgreSQL integration tests through `RecipeSearchService.SearchAsync` and HTTP `POST /api/recipes/search` (`TestWebApplicationFactory` / PostgreSQL) covering lexical-only, fallback, hybrid, continuation, and non-personalization paths.

- [x] 3.1 Add failing integration tests in `api/src/RecipeApi.Tests/Integration/RecipeLexicalSearchPostgresTests.cs` covering: (a) `spinach, feta, eggs` ranking `3/3` > `2/3` > `1/3` with `1/3` retained in both lexical-only/semantic-disabled and hybrid paths, (b) `"chicken soup"` keeping `Chicken Soup` ahead of incidental ingredient matches, (c) `epinards et fromage` and `eggs, tomatoes` ranking accurately with zero extra embedding calls, (d) single-term, concept-only, filter-only, Discovery, and Find Similar order unchanged, and (e) household ratings/votes not reordering results and continuation preserving frozen order; run `task test:database -- --filter FullyQualifiedName~RecipeLexicalSearchPostgresTests` and observe red failure.
- [x] 3.2 Integrate `IngredientOverlapScorer` into `api/src/RecipeApi/Services/RecipeSearchService.cs` for explicit typed multi-term queries (post-retrieval/merge before `OrderStrictCandidates`, recording `retrieval.ingredient_overlap.*` in `ScoreComponents`, plus parity in `BuildInMemoryTestCandidates`); run `task test:database -- --filter FullyQualifiedName~RecipeLexicalSearchPostgresTests` and `task test:database -- --filter FullyQualifiedName~HybridRecipeSearchBaselinePostgresTests` and observe all scenarios and baseline relevance assertions pass without regressions.

## 4. Final Integration and Verification

- [x] 4.1 Review the complete task-owned diff against `proposal.md`, `specs/recipe-search/spec.md`, and `design.md` (confirming zero `specs/openapi.yaml`, `api/database/schema.sql`, or `pwa/` drift), run full API unit tests (`task test:api`), full PostgreSQL database behavior suite (`task test:database`), and `task verify -- <complete-changed-paths>`, and record the verification `record_path`, exact test counts, and scenario reconciliation.

## Workflow follow-up

- Sync `openspec/changes/ingredient-overlap-search-ranking/specs/recipe-search/spec.md` and archive the change via `openspec-archive-change` once implementation and review checks pass.

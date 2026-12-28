using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Models;
using RecipeApi.Services.Ai;

namespace RecipeApi.Services;

internal sealed record RecipeSearchRetrievalResult(
    List<RankedRecipe> Candidates,
    string ResultPath,
    string? FailureClass,
    long LexicalDurationMs,
    long SemanticAttemptDurationMs);

public sealed class RecipeSearchRetrievalService
{
    private const int LexicalCandidateLimit = 50;

    private readonly RecipeDbContext db;
    private readonly IEmbeddingProvider? embeddingProvider;
    private readonly RecipeLexicalSearchRepository lexicalRepository;
    private readonly RecipeSemanticSearchRepository? semanticRepository;
    private readonly RecipeSearchRolloutOptions? rolloutOptions;
    private readonly DemoModeOptions? demoMode;
    private readonly IAiCapabilityService? aiCapability;

    internal Func<string, RecipeSearchFiltersDto?, CancellationToken, Task<List<RankedRecipe>>>? LexicalSearchOverride { get; set; }

    public RecipeSearchRetrievalService(
        RecipeDbContext db,
        IEmbeddingProvider? embeddingProvider,
        RecipeLexicalSearchRepository lexicalRepository,
        RecipeSemanticSearchRepository? semanticRepository,
        RecipeSearchRolloutOptions? rolloutOptions,
        DemoModeOptions? demoMode)
    {
        this.db = db;
        this.embeddingProvider = embeddingProvider;
        this.lexicalRepository = lexicalRepository;
        this.semanticRepository = semanticRepository;
        this.rolloutOptions = rolloutOptions;
        this.demoMode = demoMode;
    }

    [ActivatorUtilitiesConstructor]
    public RecipeSearchRetrievalService(
        RecipeDbContext db,
        IEmbeddingProvider? embeddingProvider,
        RecipeLexicalSearchRepository lexicalRepository,
        RecipeSemanticSearchRepository? semanticRepository,
        RecipeSearchRolloutOptions? rolloutOptions,
        DemoModeOptions? demoMode,
        IAiCapabilityService aiCapability)
        : this(db, embeddingProvider, lexicalRepository, semanticRepository, rolloutOptions, demoMode)
    {
        this.aiCapability = aiCapability;
    }

    internal string ConfigurationVersion => rolloutOptions?.ConfigurationVersion ?? "hybrid-search-v1";

    private RecipeSemanticSearchOptions SemanticOptions => rolloutOptions?.Semantic ?? new RecipeSemanticSearchOptions();

    internal async Task<RecipeSearchRetrievalResult> RetrieveAsync(
        IQueryable<Recipe> recipesQuery,
        string query,
        string semanticQuery,
        RecipeSearchFiltersDto appliedFilters,
        Guid[]? gotoRecipeIds,
        CancellationToken ct,
        string[]? builtInFocuses = null,
        string[]? customConcepts = null)
    {
        long lexicalDurationMs = 0;
        long semanticAttemptDurationMs = 0;
        string? failureClass = null;

        List<RankedRecipe> candidates;
        var resultPath = "lexical-only";
        var conceptOnly = string.IsNullOrWhiteSpace(query);
        var builtInFocusOnly = conceptOnly && builtInFocuses is { Length: > 0 } && customConcepts is not { Length: > 0 };
        var aiActive = aiCapability?.IsActive ?? (embeddingProvider is GeminiEmbeddingProvider gep ? gep.IsAiActive : true);
        var canAttemptSemantic = !builtInFocusOnly && demoMode?.Enabled != true && aiActive && embeddingProvider is not null && semanticRepository is not null && SemanticOptions.Enabled;
        var fallbackLexicalQuery = !conceptOnly ? query : string.Join(" ", customConcepts ?? []);
        var lexicalCandidates = new List<RankedRecipe>();
        if (!conceptOnly && canAttemptSemantic)
        {
            var lexicalStopwatch = System.Diagnostics.Stopwatch.StartNew();
            lexicalCandidates = await GetLexicalCandidatesAsync(recipesQuery, query, appliedFilters, ct, gotoRecipeIds: gotoRecipeIds, focuses: builtInFocuses);
            lexicalStopwatch.Stop();
            lexicalDurationMs = lexicalStopwatch.ElapsedMilliseconds;
        }

        if (canAttemptSemantic)
        {
            var semanticAttemptStopwatch = System.Diagnostics.Stopwatch.StartNew();
            try
            {
                using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
                cts.CancelAfter(TimeSpan.FromMilliseconds(2000));

                var vectorCandidates = await VectorSearchAsync(semanticQuery, recipesQuery, appliedFilters, cts.Token, gotoRecipeIds, builtInFocuses);
                candidates = conceptOnly ? vectorCandidates : RecipeSearchRanking.MergeCandidates(lexicalCandidates, vectorCandidates, SemanticOptions);
                resultPath = conceptOnly ? "semantic-only" : "hybrid";
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested)
            {
                throw;
            }
            catch (OperationCanceledException)
            {
                candidates = await GetLexicalCandidatesAsync(
                    recipesQuery,
                    fallbackLexicalQuery,
                    appliedFilters,
                    ct,
                    gotoRecipeIds: gotoRecipeIds,
                    prioritizeMultiTermMatches: !conceptOnly,
                    focuses: builtInFocuses);
                resultPath = "fallback-lexical";
                failureClass = "semantic_budget_exhausted";
            }
            catch (Exception)
            {
                candidates = await GetLexicalCandidatesAsync(
                    recipesQuery,
                    fallbackLexicalQuery,
                    appliedFilters,
                    ct,
                    gotoRecipeIds: gotoRecipeIds,
                    prioritizeMultiTermMatches: !conceptOnly,
                    focuses: builtInFocuses);
                resultPath = "fallback-lexical";
                failureClass = "semantic_provider_or_vector_error";
            }
            finally
            {
                semanticAttemptStopwatch.Stop();
                semanticAttemptDurationMs = semanticAttemptStopwatch.ElapsedMilliseconds;
            }
        }
        else
        {
            var lexicalStopwatch = System.Diagnostics.Stopwatch.StartNew();
            candidates = await GetLexicalCandidatesAsync(
                recipesQuery,
                fallbackLexicalQuery,
                appliedFilters,
                ct,
                gotoRecipeIds: gotoRecipeIds,
                prioritizeMultiTermMatches: !conceptOnly,
                focuses: builtInFocuses);
            lexicalStopwatch.Stop();
            lexicalDurationMs = lexicalStopwatch.ElapsedMilliseconds;
            resultPath = conceptOnly && !builtInFocusOnly ? "fallback-lexical" : resultPath;
        }

        return new RecipeSearchRetrievalResult(candidates, resultPath, failureClass, lexicalDurationMs, semanticAttemptDurationMs);
    }

    internal async Task<SearchIndexCoverage> GetIndexCoverageAsync(CancellationToken ct)
    {
        var eligibleRecipeCount = await db.Recipes.AsNoTracking()
            .CountAsync(recipe => recipe.DeletedAt == null && recipe.IsReady, ct);
        var readyDocuments = db.RecipeSearchDocuments.AsNoTracking()
            .Join(db.Recipes.AsNoTracking(), document => document.RecipeId, recipe => recipe.Id, (document, recipe) => new { document, recipe })
            .Where(item => item.recipe.DeletedAt == null && item.recipe.IsReady && item.document.IndexStatus == "ready");
        var readyDocumentCount = await readyDocuments.CountAsync(ct);
        var readyEmbeddingCount = await readyDocuments
            .CountAsync(item => item.document.EmbeddingStatus == "ready" && item.document.EmbeddingFingerprint == item.document.SourceFingerprint, ct);
        return new SearchIndexCoverage(eligibleRecipeCount, readyDocumentCount, readyEmbeddingCount);
    }

    private async Task<List<RankedRecipe>> VectorSearchAsync(
        string query,
        IQueryable<Recipe> recipesQuery,
        RecipeSearchFiltersDto filters,
        CancellationToken ct,
        Guid[]? gotoRecipeIds,
        string[]? focuses = null)
    {
        if (embeddingProvider is null || semanticRepository is null) return [];

        var queryVector = await embeddingProvider.GenerateAsync(query, ct);
        var vectorCandidates = await semanticRepository.SearchAsync(queryVector, filters, SemanticOptions, null, ct, gotoRecipeIds, focuses);
        var ids = vectorCandidates.Select(candidate => candidate.RecipeId).ToArray();
        var recipes = ids.Length == 0
            ? new Dictionary<Guid, Recipe>()
            : await recipesQuery.Where(recipe => ids.Contains(recipe.Id)).ToDictionaryAsync(recipe => recipe.Id, ct);

        return vectorCandidates
            .Where(candidate => recipes.ContainsKey(candidate.RecipeId))
            .Select(candidate => new RankedRecipe(
                recipes[candidate.RecipeId],
                candidate.Score,
                [new RecipeSearchReasonDto { Source = "semantic-match", Label = "Matches the meaning of your search" }],
                new Dictionary<string, double> { ["retrieval.semantic.raw"] = candidate.Score }))
            .ToList();
    }

    private async Task<List<RankedRecipe>> GetLexicalCandidatesAsync(
        IQueryable<Recipe> recipesQuery,
        string query,
        RecipeSearchFiltersDto? filters,
        CancellationToken ct,
        Guid? excludedRecipeId = null,
        Guid[]? gotoRecipeIds = null,
        bool prioritizeMultiTermMatches = true,
        string[]? focuses = null)
    {
        if (LexicalSearchOverride is not null)
        {
            return await LexicalSearchOverride(query, filters, ct);
        }

        var databaseCandidates = await lexicalRepository.SearchAsync(query, filters ?? new RecipeSearchFiltersDto(), LexicalCandidateLimit, excludedRecipeId, ct, gotoRecipeIds, prioritizeMultiTermMatches, focuses);
        var candidateIds = databaseCandidates.Select(candidate => candidate.RecipeId).ToArray();
        var recipesById = candidateIds.Length == 0
            ? new Dictionary<Guid, Recipe>()
            : await recipesQuery.Where(recipe => candidateIds.Contains(recipe.Id)).ToDictionaryAsync(recipe => recipe.Id, ct);

        return databaseCandidates
            .Where(candidate => recipesById.ContainsKey(candidate.RecipeId))
            .Select(candidate => new RankedRecipe(
                recipesById[candidate.RecipeId],
                candidate.Score,
                RecipeSearchRanking.BuildLexicalReasons(recipesById[candidate.RecipeId], query),
                new Dictionary<string, double> { ["retrieval.lexical.raw"] = candidate.Score }))
            .ToList();
    }
}

using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Models;

namespace RecipeApi.Services;

public partial class RecipeSearchService(
    IClock clock,
    HistoricalInterestService historicalInterest,
    RecipeDbContext db,
    ISearchTelemetry telemetry,
    RecipeSearchContinuationStore continuationStore,
    GoToService goToService,
    DeploymentCalendar deploymentCalendar,
    IEmbeddingProvider? embeddingProvider = null,
    RecipeLexicalSearchRepository? lexicalRepository = null,
    RecipeSemanticSearchRepository? semanticRepository = null,
    RecipeSearchRolloutOptions? rolloutOptions = null,
    RecipeSearchFilterOptions? filterOptions = null,
    DemoModeOptions? demoMode = null)
{
    private const int DefaultLimit = 12;
    private const int MaxLimit = 50;
    private const int LexicalCandidateLimit = 50;
    private const string QuickRecipePattern = "^(?:\\s*)(?:pt(?:0h(?:[0-2]?\\d|30)m?|(?:[0-2]?\\d|30)m)|(?:[1-9]|[12]\\d|30)\\s*(?:m|min|mins|minute|minutes))(?:\\s*)$";
    private readonly IClock _clock = clock;
    private readonly RecipeSearchFilterOptions? _filterOptions = filterOptions;
    private readonly HistoricalInterestService _history = historicalInterest;

    public async Task<RecipeSearchResponseDto> SearchAsync(RecipeSearchRequestDto dto, CancellationToken ct = default)
    {
        var stopwatch = System.Diagnostics.Stopwatch.StartNew();
        var correlationId = Guid.NewGuid().ToString();
        var configurationVersion = rolloutOptions?.ConfigurationVersion ?? "hybrid-search-v1";
        long lexicalDurationMs = 0;
        long semanticAttemptDurationMs = 0;
        long rerankingDurationMs = 0;
        string? failureClass = null;
        var query = dto.Query?.Trim() ?? string.Empty;
        var concepts = RecipeSearchRanking.NormalizeConcepts(dto.Preferences?.Concepts);
        var semanticQuery = RecipeSearchRanking.CreateSemanticQuery(query, concepts);
        var limit = Math.Clamp(dto.Limit ?? DefaultLimit, 1, MaxLimit);
        var appliedFilters = dto.Filters ?? new RecipeSearchFiltersDto();
        var gotoRecipeIds = appliedFilters.GotoOnly == true
            ? await goToService.GetConfiguredRecipeIdsAsync()
            : null;
        var canonicalFilters = RecipeSearchPredicate.Canonicalize(appliedFilters);
        var hasEffectiveFilters = canonicalFilters.HasAny;
        var searchMode = RecipeSearchRanking.ClassifySearchMode(dto.SimilarToRecipeId, query, concepts, hasEffectiveFilters);
        var recoveryGeneration = await db.RecoveryPublications.AsNoTracking().Select(r => (Guid?)r.OperationId).SingleOrDefaultAsync(ct);
        var continuationFingerprint = RecipeSearchRanking.CreateContinuationFingerprint(dto, query, concepts, searchMode, canonicalFilters) + ":" + recoveryGeneration;

        telemetry.Emit(SearchTelemetryEvents.SearchRequested, new()
        {
            ["correlationId"] = correlationId,
            ["configurationVersion"] = configurationVersion,
            ["mode"] = searchMode,
            ["hasPlanner"] = dto.WeekOffset is not null,
            ["hasFilters"] = hasEffectiveFilters
        });

        // 1. Build Base Query with Filters
        var recipesQuery = db.Recipes
            .AsNoTracking()
            .Where(recipe =>
                recipe.DeletedAt == null &&
                (recipe.IsReady || (appliedFilters.ReportedOnly == true || appliedFilters.ReadyToReviewOnly == true)
                    && db.RecipeImportReports.Any(report => report.RecipeId == recipe.Id)));

        recipesQuery = RecipeSearchPredicate.Apply(recipesQuery, appliedFilters, db, _clock.UtcNow, gotoRecipeIds);

        if (!string.IsNullOrWhiteSpace(dto.ContinuationToken))
            return await ContinueAsync(dto.ContinuationToken, continuationFingerprint, recipesQuery, limit, ct);

        if (searchMode == "discovery")
            return await BrowseAsync(recipesQuery, appliedFilters, searchMode, limit, continuationFingerprint, dto.WeekOffset, ct);

        if (string.IsNullOrWhiteSpace(semanticQuery) && searchMode == "explicit")
            return await FilterOnlyAsync(recipesQuery, appliedFilters, limit, continuationFingerprint, ct);

        // 2. Retrieval
        var candidates = new List<RankedRecipe>();
        var resultPath = "lexical-only";

        if (dto.SimilarToRecipeId is not null)
        {
            // Similar Mode: retrieve based on target recipe embedding
            candidates = await SimilarSearchAsync(dto.SimilarToRecipeId.Value, recipesQuery, appliedFilters, ct, gotoRecipeIds);
            resultPath = "similar";
        }
        else
        {
            // Standard/Agent Hybrid Search
            var conceptOnly = string.IsNullOrWhiteSpace(query);
            var lexicalCandidates = new List<RankedRecipe>();
            if (!conceptOnly)
            {
                var lexicalStopwatch = System.Diagnostics.Stopwatch.StartNew();
                lexicalCandidates = await GetLexicalCandidatesAsync(recipesQuery, query, appliedFilters, ct, gotoRecipeIds: gotoRecipeIds);
                lexicalStopwatch.Stop();
                lexicalDurationMs = lexicalStopwatch.ElapsedMilliseconds;
            }

            if (demoMode?.Enabled != true && embeddingProvider is not null && semanticRepository is not null && SemanticOptions.Enabled)
            {
                var semanticAttemptStopwatch = System.Diagnostics.Stopwatch.StartNew();
                try
                {
                    // The provider call and PostgreSQL vector query share one 2000 ms budget.
                    using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
                    cts.CancelAfter(TimeSpan.FromMilliseconds(2000));

                    var vectorCandidates = await VectorSearchAsync(semanticQuery, recipesQuery, appliedFilters, cts.Token, gotoRecipeIds);
                    candidates = conceptOnly ? vectorCandidates : RecipeSearchRanking.MergeCandidates(lexicalCandidates, vectorCandidates, SemanticOptions);
                    resultPath = conceptOnly ? "semantic-only" : "hybrid";
                }
                catch (OperationCanceledException) when (ct.IsCancellationRequested)
                {
                    throw;
                }
                catch (OperationCanceledException)
                {
                    candidates = conceptOnly
                        ? await GetLexicalCandidatesAsync(recipesQuery, semanticQuery, appliedFilters, ct, gotoRecipeIds: gotoRecipeIds, prioritizeMultiTermMatches: false)
                        : lexicalCandidates;
                    resultPath = "fallback-lexical";
                    failureClass = "semantic_budget_exhausted";
                    telemetry.Emit(SearchTelemetryEvents.SearchFallbackServed, new()
                    {
                        ["correlationId"] = correlationId,
                        ["configurationVersion"] = configurationVersion,
                        ["failureClass"] = failureClass
                    });
                }
                catch (Exception)
                {
                    candidates = conceptOnly
                        ? await GetLexicalCandidatesAsync(recipesQuery, semanticQuery, appliedFilters, ct, gotoRecipeIds: gotoRecipeIds, prioritizeMultiTermMatches: false)
                        : lexicalCandidates;
                    resultPath = "fallback-lexical";
                    failureClass = "semantic_provider_or_vector_error";
                    telemetry.Emit(SearchTelemetryEvents.SearchFallbackServed, new()
                    {
                        ["correlationId"] = correlationId,
                        ["configurationVersion"] = configurationVersion,
                        ["failureClass"] = failureClass
                    });
                }
                finally
                {
                    semanticAttemptStopwatch.Stop();
                    semanticAttemptDurationMs = semanticAttemptStopwatch.ElapsedMilliseconds;
                }
            }
            else
            {
                candidates = conceptOnly
                    ? await GetLexicalCandidatesAsync(recipesQuery, semanticQuery, appliedFilters, ct, gotoRecipeIds: gotoRecipeIds, prioritizeMultiTermMatches: false)
                    : lexicalCandidates;
                resultPath = conceptOnly ? "fallback-lexical" : resultPath;
            }
        }
        if (searchMode == "explicit" && dto.SimilarToRecipeId is null && !string.IsNullOrWhiteSpace(query))
            candidates = RecipeSearchRanking.ApplyIngredientOverlapScoring(candidates, query);

        // 3. Strict-mode ordering. Discovery returns above through its separately personalized browse pipeline.
        var finalCandidates = RecipeSearchRanking.OrderStrictCandidates(candidates, searchMode, appliedFilters);

        var candidateIds = finalCandidates.Select(candidate => candidate.Recipe.Id).ToList();
        var reportStatuses = candidateIds.Count == 0
            ? new Dictionary<Guid, RecipeImportReportStatus>()
            : await db.RecipeImportReports
                .AsNoTracking()
                .Where(report => candidateIds.Contains(report.RecipeId))
                .ToDictionaryAsync(report => report.RecipeId, report => report.Status, ct);

        var reviewFilterActive = appliedFilters.ReportedOnly == true || appliedFilters.ReadyToReviewOnly == true;
        var (topPick, resultsList) = RecipeSearchRanking.SelectStrictTopPick(finalCandidates, reportStatuses, reviewFilterActive);

        RecipeSearchResultDto? finalTopPick = topPick != null ? RecipeSearchRanking.MapResult(topPick, reportStatuses) : null;

        var results = resultsList
            .Take(limit)
            .Select(candidate => RecipeSearchRanking.MapResult(candidate, reportStatuses))
            .ToList();

        var response = new RecipeSearchResponseDto
        {
            TopPick = finalTopPick,
            Results = results,
            AppliedFilters = appliedFilters,
            SearchMode = searchMode,
            ResultPath = resultPath
        };

        var remainingResults = resultsList
            .Skip(limit)
            .Select(candidate => RecipeSearchRanking.MapResult(candidate, reportStatuses))
            .ToList();
        if (remainingResults.Count > 0)
        {
            var store = continuationStore;
            response.NextCursor = store.StoreRanked(continuationFingerprint, remainingResults, response);
        }

        stopwatch.Stop();
        var coverage = await GetIndexCoverageAsync(ct);
        telemetry.Emit(SearchTelemetryEvents.SearchCompleted, new()
        {
            ["correlationId"] = correlationId,
            ["configurationVersion"] = configurationVersion,
            ["mode"] = searchMode,
            ["resultPath"] = response.ResultPath,
            ["servingPath"] = RecipeSearchRanking.GetTelemetryPath(response.ResultPath),
            ["latencyPopulation"] = RecipeSearchRanking.GetLatencyPopulation(response.ResultPath),
            ["failureClass"] = failureClass ?? "none",
            ["resultCount"] = results.Count,
            ["topPickPresent"] = response.TopPick is not null,
            ["durationMs"] = stopwatch.ElapsedMilliseconds,
            ["lexicalDurationMs"] = lexicalDurationMs,
            ["semanticAttemptDurationMs"] = semanticAttemptDurationMs,
            ["rerankingDurationMs"] = rerankingDurationMs,
            ["eligibleRecipeCount"] = coverage.EligibleRecipeCount,
            ["readyDocumentCount"] = coverage.ReadyDocumentCount,
            ["readyEmbeddingCount"] = coverage.ReadyEmbeddingCount
        });

        if (results.Count == 0)
        {
            telemetry.Emit(SearchTelemetryEvents.SearchEmptyResults, new()
            {
                ["correlationId"] = correlationId,
                ["configurationVersion"] = configurationVersion,
                ["mode"] = searchMode,
                ["hasFilters"] = dto.Filters is not null
            });
        }

        return response;
    }

    private async Task<RecipeSearchResponseDto> ContinueAsync(
        string token,
        string fingerprint,
        IQueryable<Recipe> recipesQuery,
        int limit,
        CancellationToken ct)
    {
        var store = continuationStore;
        var continuation = store.Get(token, fingerprint);
        return continuation switch
        {
            RecipeSearchContinuationStore.RankedContinuation ranked => await ContinueRankedAsync(ranked, fingerprint, recipesQuery, limit, store, ct),
            RecipeSearchContinuationStore.BrowseContinuation browse => await ContinueBrowseAsync(browse, fingerprint, recipesQuery, limit, store, ct),
            _ => throw new RecipeSearchContinuationExpiredException()
        };
    }

    private async Task<RecipeSearchResponseDto> ContinueRankedAsync(
        RecipeSearchContinuationStore.RankedContinuation continuation,
        string fingerprint,
        IQueryable<Recipe> recipesQuery,
        int limit,
        RecipeSearchContinuationStore store,
        CancellationToken ct)
    {
        var ids = continuation.Results.Select(result => result.Id).ToArray();
        var eligibleIds = await recipesQuery.Where(recipe => ids.Contains(recipe.Id)).Select(recipe => recipe.Id).ToHashSetAsync(ct);
        var eligible = continuation.Results.Where(result => eligibleIds.Contains(result.Id)).ToList();
        var page = eligible.Take(limit).Select(RecipeSearchContinuationStore.Clone).ToList();
        var response = RecipeSearchContinuationStore.Clone(continuation.Response);
        response.TopPick = null;
        response.Results = page;
        response.NextCursor = eligible.Count > limit
            ? store.StoreRanked(fingerprint, eligible.Skip(limit).ToList(), response)
            : null;
        return response;
    }

    private async Task<RecipeSearchResponseDto> BrowseAsync(
        IQueryable<Recipe> recipesQuery,
        RecipeSearchFiltersDto filters,
        string searchMode,
        int limit,
        string fingerprint,
        int? weekOffset,
        CancellationToken ct)
    {
        await using var rankingBoundary = await VotingBoundary.BeginAsync(db, ct);
        var history = await _history.CaptureAsync(ct);
        var ranked = await GetBrowseRankedRecipesAsync(recipesQuery, filters, weekOffset, history, ct);
        var recipes = ranked.Take(limit + 2).Select(candidate => candidate.Recipe).ToList();
        var candidates = RecipeSearchRanking.BuildDefaultCandidates(recipes);
        var promotionEligibleIds = ranked.Where(candidate => candidate.IsPromotionEligible).Select(candidate => candidate.Recipe.Id).ToHashSet();
        var reportStatuses = await GetReportStatusesAsync(candidates.Select(candidate => candidate.Recipe.Id), ct);
        var reviewFilterActive = filters.ReportedOnly == true || filters.ReadyToReviewOnly == true;
        var topPick = reviewFilterActive ? null : candidates.FirstOrDefault(candidate =>
            promotionEligibleIds.Contains(candidate.Recipe.Id) && !reportStatuses.ContainsKey(candidate.Recipe.Id));
        var alternatives = candidates.Where(candidate => candidate.Recipe.Id != topPick?.Recipe.Id).ToList();
        var results = alternatives.Take(limit).Select(candidate => RecipeSearchRanking.MapResult(candidate, reportStatuses, promotionEligibleIds.Contains(candidate.Recipe.Id))).ToList();
        var response = new RecipeSearchResponseDto
        {
            TopPick = topPick is null ? null : RecipeSearchRanking.MapResult(topPick, reportStatuses, true),
            Results = results,
            AppliedFilters = filters,
            SearchMode = searchMode,
            ResultPath = "browse"
        };

        if (alternatives.Count > limit && results.Count > 0)
        {
            var last = alternatives[limit - 1].Recipe;
            var store = continuationStore;
            response.NextCursor = store.StoreBrowse(
                fingerprint,
                new RecipeSearchContinuationStore.BrowsePosition(last.LastCookedDate, last.CreatedAt, last.Id, weekOffset, history.Generation),
                topPick?.Recipe.Id,
                response);
        }

        return response;
    }

    private async Task<RecipeSearchResponseDto> FilterOnlyAsync(
        IQueryable<Recipe> recipesQuery,
        RecipeSearchFiltersDto filters,
        int limit,
        string fingerprint,
        CancellationToken ct)
    {
        var recipes = await BrowseProjection(ApplyBrowseQuickEligibility(recipesQuery, filters)).ToListAsync(ct);
        var orderedRecipes = filters.NotCookedInLongTime == true
            ? recipes
                .OrderBy(recipe => recipe.LastCookedDate)
                .ThenByDescending(recipe => recipe.CreatedAt)
                .ThenBy(recipe => RecipeSearchRanking.Normalize(recipe.Name), StringComparer.Ordinal)
                .ToList()
            : recipes
                .OrderByDescending(recipe => recipe.CreatedAt)
                .ThenBy(recipe => RecipeSearchRanking.Normalize(recipe.Name), StringComparer.Ordinal)
                .ToList();
        var candidates = RecipeSearchRanking.BuildDefaultCandidates(orderedRecipes);
        var reportStatuses = await GetReportStatusesAsync(candidates.Select(candidate => candidate.Recipe.Id), ct);
        var reviewFilterActive = filters.ReportedOnly == true || filters.ReadyToReviewOnly == true;
        var (topPick, alternatives) = RecipeSearchRanking.SelectStrictTopPick(candidates, reportStatuses, reviewFilterActive);
        var results = alternatives.Take(limit).Select(candidate => RecipeSearchRanking.MapResult(candidate, reportStatuses)).ToList();
        var response = new RecipeSearchResponseDto
        {
            TopPick = topPick is null ? null : RecipeSearchRanking.MapResult(topPick, reportStatuses),
            Results = results,
            AppliedFilters = filters,
            SearchMode = "explicit",
            ResultPath = "browse"
        };

        var remaining = alternatives.Skip(limit).Select(candidate => RecipeSearchRanking.MapResult(candidate, reportStatuses)).ToList();
        if (remaining.Count > 0)
        {
            var store = continuationStore;
            response.NextCursor = store.StoreRanked(fingerprint, remaining, response);
        }

        return response;
    }

    private async Task<RecipeSearchResponseDto> ContinueBrowseAsync(
        RecipeSearchContinuationStore.BrowseContinuation continuation,
        string fingerprint,
        IQueryable<Recipe> recipesQuery,
        int limit,
        RecipeSearchContinuationStore store,
        CancellationToken ct)
    {
        await using var rankingBoundary = await VotingBoundary.BeginAsync(db, ct);
        var history = await _history.CaptureAsync(ct);
        if (continuation.Position.HistoryGeneration != history.Generation) throw new RecipeSearchContinuationExpiredException();
        var ranked = await GetBrowseRankedRecipesAsync(recipesQuery, continuation.Response.AppliedFilters, continuation.Position.WeekOffset, history, ct);
        var afterPosition = ranked.SkipWhile(candidate => candidate.Recipe.Id != continuation.Position.Id).Skip(1);
        if (continuation.TopPickId is Guid topPickId)
            afterPosition = afterPosition.Where(candidate => candidate.Recipe.Id != topPickId);
        var recipes = afterPosition.Take(limit + 1).Select(candidate => candidate.Recipe).ToList();
        var candidates = RecipeSearchRanking.BuildDefaultCandidates(recipes);
        var promotionEligibleIds = ranked.Where(candidate => candidate.IsPromotionEligible).Select(candidate => candidate.Recipe.Id).ToHashSet();
        var reportStatuses = await GetReportStatusesAsync(candidates.Select(candidate => candidate.Recipe.Id), ct);
        var results = candidates.Take(limit).Select(candidate => RecipeSearchRanking.MapResult(candidate, reportStatuses, promotionEligibleIds.Contains(candidate.Recipe.Id))).ToList();
        var response = RecipeSearchContinuationStore.Clone(continuation.Response);
        response.TopPick = null;
        response.Results = results;
        response.NextCursor = candidates.Count > limit && results.Count > 0
            ? store.StoreBrowse(fingerprint, new RecipeSearchContinuationStore.BrowsePosition(candidates[limit - 1].Recipe.LastCookedDate, candidates[limit - 1].Recipe.CreatedAt, candidates[limit - 1].Recipe.Id, continuation.Position.WeekOffset, history.Generation), continuation.TopPickId, response)
            : null;
        return response;
    }

    private static IQueryable<Recipe> ApplyBrowseQuickEligibility(IQueryable<Recipe> recipes, RecipeSearchFiltersDto filters) =>
        filters.QuickOnly == true
            ? recipes.Where(recipe => recipe.TotalTime != null && Regex.IsMatch(recipe.TotalTime, QuickRecipePattern, RegexOptions.IgnoreCase))
            : recipes;

    private static IQueryable<Recipe> BrowseProjection(IQueryable<Recipe> recipes) => recipes.Select(recipe => new Recipe
    {
        Id = recipe.Id,
        Name = recipe.Name,
        Description = recipe.Description,
        TotalTime = recipe.TotalTime,
        Rating = recipe.Rating,
        IsDiscoverable = recipe.IsDiscoverable,
        Notes = recipe.Notes,
        CreatedAt = recipe.CreatedAt,
        LastCookedDate = recipe.LastCookedDate
    });

    private async Task<List<BrowseRankedRecipe>> GetBrowseRankedRecipesAsync(
        IQueryable<Recipe> recipesQuery,
        RecipeSearchFiltersDto filters,
        int? selectedWeekOffset,
        HistoricalInterestSnapshot history,
        CancellationToken ct)
    {
        var now = _clock.UtcNow;
        var today = deploymentCalendar.Capture(now).Today;
        var weekOffset = selectedWeekOffset ?? 0;
        var (monday, sunday) = GetWeekBounds(weekOffset, today);
        var intervalStart = today.AddDays(-(_filterOptions?.RediscoveryIntervalDays ?? RecipeSearchFilterOptions.DefaultRediscoveryIntervalDays));
        var recipes = await BrowseProjection(ApplyBrowseQuickEligibility(recipesQuery, filters)).ToListAsync(ct);
        var recipeIds = recipes.Select(recipe => recipe.Id).ToArray();
        var facts = await db.RecipeSearchAffinityFacts.AsNoTracking()
            .Where(fact => recipeIds.Contains(fact.RecipeId))
            .ToDictionaryAsync(fact => fact.RecipeId, ct);
        var blocked = await db.SupperDishes.AsNoTracking()
            .Where(dish => recipeIds.Contains(dish.RecipeId) && dish.Occurrence != null &&
                ((dish.Occurrence.Date >= today && (dish.Occurrence.Status == CalendarEventStatus.Planned || dish.Occurrence.Status == CalendarEventStatus.Locked || dish.Occurrence.Status == CalendarEventStatus.AwaitingConsensus)) ||
                 (dish.Occurrence.Date >= monday && dish.Occurrence.Date <= sunday && dish.Occurrence.Status == CalendarEventStatus.Cooked)))
            .Select(dish => dish.RecipeId)
            .ToHashSetAsync(ct);

        return recipes
            .Select(recipe =>
            {
                facts.TryGetValue(recipe.Id, out var fact);
                var calendarEligible = !blocked.Contains(recipe.Id);
                var eligible = calendarEligible && fact is { Affinity: > 0, LastCookedOn: not null } && fact.LastCookedOn <= intervalStart;
                return new BrowseRankedRecipe(recipe, fact?.Affinity ?? 0, fact?.LastCookedOn, eligible, calendarEligible);
            })
            .OrderByDescending(candidate => candidate.IsPromotionEligible)
            .ThenByDescending(candidate => candidate.IsPromotionEligible ? candidate.Affinity : 0)
            .ThenBy(candidate => candidate.IsPromotionEligible ? candidate.AffinityLastCookedOn : null)
            .ThenBy(candidate => candidate.Recipe.LastCookedDate.HasValue ? 1 : 0)
            .ThenBy(candidate => candidate.Recipe.LastCookedDate)
            .ThenByDescending(candidate => history.Signal(candidate.Recipe.Id))
            .ThenByDescending(candidate => candidate.Recipe.CreatedAt)
            .ThenBy(candidate => candidate.Recipe.Id)
            .ToList();
    }

    private static (DateOnly Monday, DateOnly Sunday) GetWeekBounds(int weekOffset, DateOnly today)
    {
        var monday = today.AddDays(-((int)today.DayOfWeek + 6) % 7 + weekOffset * 7);
        return (monday, monday.AddDays(6));
    }

    private async Task<Dictionary<Guid, RecipeImportReportStatus>> GetReportStatusesAsync(IEnumerable<Guid> recipeIds, CancellationToken ct)
    {
        var ids = recipeIds.Distinct().ToArray();
        return ids.Length == 0
            ? []
            : await db.RecipeImportReports.AsNoTracking().Where(report => ids.Contains(report.RecipeId))
                .ToDictionaryAsync(report => report.RecipeId, report => report.Status, ct);
    }

    private RecipeSemanticSearchOptions SemanticOptions => rolloutOptions?.Semantic ?? new RecipeSemanticSearchOptions();

    private async Task<List<RankedRecipe>> VectorSearchAsync(
        string query,
        IQueryable<Recipe> recipesQuery,
        RecipeSearchFiltersDto filters,
        CancellationToken ct,
        Guid[]? gotoRecipeIds)
    {
        if (embeddingProvider is null || semanticRepository is null) return [];

        var queryVector = await embeddingProvider.GenerateAsync(query, ct);
        var vectorCandidates = await semanticRepository.SearchAsync(queryVector, filters, SemanticOptions, null, ct, gotoRecipeIds);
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

    private async Task<List<RankedRecipe>> SimilarSearchAsync(
        Guid similarToId,
        IQueryable<Recipe> recipesQuery,
        RecipeSearchFiltersDto appliedFilters,
        CancellationToken ct,
        Guid[]? gotoRecipeIds)
    {
        var source = await db.Recipes.AsNoTracking()
            .Where(recipe => recipe.Id == similarToId && recipe.DeletedAt == null && recipe.IsReady)
            .Select(recipe => new
            {
                Recipe = recipe,
                Document = db.RecipeSearchDocuments.AsNoTracking().FirstOrDefault(document => document.RecipeId == recipe.Id)
            })
            .FirstOrDefaultAsync(ct);
        if (source is null) return [];

        var sourceInput = RecipeSearchRanking.ToSimilarityInput(source.Recipe);
        var sourceEmbedding = source.Document?.Embedding;
        var hasCompatibleSourceEmbedding = SemanticOptions.Enabled
            && source.Document is
            {
                IndexStatus: "ready",
                EmbeddingStatus: "ready",
                EmbeddingJson: not null
            }
            && source.Document.EmbeddingFingerprint == source.Document.SourceFingerprint
            && source.Document.EmbeddingModel == SemanticOptions.EmbeddingModel
            && source.Document.EmbeddingVersion == SemanticOptions.EmbeddingVersion
            && sourceEmbedding is { Length: var dimensions } && dimensions == SemanticOptions.EmbeddingDimensions;

        if (!hasCompatibleSourceEmbedding || semanticRepository is null)
            return await SimilarLexicalFallbackAsync(source.Recipe, recipesQuery, appliedFilters, ct, gotoRecipeIds);

        try
        {
            using var semanticBudget = CancellationTokenSource.CreateLinkedTokenSource(ct);
            semanticBudget.CancelAfter(TimeSpan.FromMilliseconds(300));

            var semanticCandidates = await semanticRepository.SearchAsync(
                sourceEmbedding!,
                appliedFilters,
                SemanticOptions,
                similarToId,
                semanticBudget.Token,
                gotoRecipeIds);
            var ids = semanticCandidates.Select(candidate => candidate.RecipeId).ToArray();
            var recipes = ids.Length == 0
                ? new Dictionary<Guid, Recipe>()
                : await recipesQuery.Where(recipe => recipe.Id != similarToId && ids.Contains(recipe.Id)).ToDictionaryAsync(recipe => recipe.Id, ct);
            var scorer = new RecipeSimilarityScorer();

            return semanticCandidates
                .Where(candidate => recipes.ContainsKey(candidate.RecipeId))
                .Select(candidate => RecipeSearchRanking.ToSimilarRankedRecipe(recipes[candidate.RecipeId], sourceInput, candidate.Score, scorer, "semantic-match"))
                .ToList();
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception)
        {
            return await SimilarLexicalFallbackAsync(source.Recipe, recipesQuery, appliedFilters, ct, gotoRecipeIds);
        }
    }

    private async Task<List<RankedRecipe>> SimilarLexicalFallbackAsync(
        Recipe source,
        IQueryable<Recipe> recipesQuery,
        RecipeSearchFiltersDto appliedFilters,
        CancellationToken ct,
        Guid[]? gotoRecipeIds)
    {
        var query = RecipeSearchRanking.BuildSimilarLexicalQuery(source);
        if (string.IsNullOrWhiteSpace(query)) return [];

        var lexicalCandidates = await GetLexicalCandidatesAsync(
            recipesQuery.Where(recipe => recipe.Id != source.Id), query, appliedFilters, ct, source.Id, gotoRecipeIds, prioritizeMultiTermMatches: false);
        var sourceInput = RecipeSearchRanking.ToSimilarityInput(source);
        var scorer = new RecipeSimilarityScorer();
        return lexicalCandidates
            .Select(candidate => RecipeSearchRanking.ToSimilarRankedRecipe(candidate.Recipe, sourceInput, 0d, scorer, "lexical-match"))
            .ToList();
    }

    private async Task<List<RankedRecipe>> GetLexicalCandidatesAsync(
        IQueryable<Recipe> recipesQuery,
        string query,
        RecipeSearchFiltersDto? filters,
        CancellationToken ct,
        Guid? excludedRecipeId = null,
        Guid[]? gotoRecipeIds = null,
        bool prioritizeMultiTermMatches = true)
    {
        if (lexicalRepository is null)
        {
            if (db.Database.IsRelational())
                throw new InvalidOperationException("Database lexical retrieval must be registered.");

            // The integration factory uses EF's in-memory provider, which cannot execute
            // PostgreSQL's trigram query. This branch is deliberately unavailable to
            // relational serving and keeps the public endpoint testable there.
            var recipes = await recipesQuery.ToListAsync(ct);
            return RecipeSearchRanking.BuildInMemoryTestCandidates(recipes, query, prioritizeMultiTermMatches).Take(LexicalCandidateLimit).ToList();
        }

        var repository = lexicalRepository;
        var databaseCandidates = await repository.SearchAsync(query, filters ?? new RecipeSearchFiltersDto(), LexicalCandidateLimit, excludedRecipeId, ct, gotoRecipeIds, prioritizeMultiTermMatches);
        var candidateIds = databaseCandidates.Select(candidate => candidate.RecipeId).ToArray();
        var recipesById = candidateIds.Length == 0
            ? new Dictionary<Guid, Recipe>()
            : await recipesQuery.Where(recipe => candidateIds.Contains(recipe.Id)).ToDictionaryAsync(recipe => recipe.Id, ct);

        return databaseCandidates
            .Where(candidate => recipesById.ContainsKey(candidate.RecipeId))
            .Select(candidate => new RankedRecipe(
                recipesById[candidate.RecipeId],
                candidate.Score,
                [new RecipeSearchReasonDto { Source = "name-match", Label = "Matches your search" }],
                new Dictionary<string, double> { ["retrieval.lexical.raw"] = candidate.Score }))
            .ToList();
    }

    private async Task<SearchIndexCoverage> GetIndexCoverageAsync(CancellationToken ct)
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
}

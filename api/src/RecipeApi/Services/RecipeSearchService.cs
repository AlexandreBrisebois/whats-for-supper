using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Dto;

namespace RecipeApi.Services;

public class RecipeSearchService(
    IClock clock,
    RecipeDbContext db,
    ISearchTelemetry telemetry,
    GoToService goToService,
    RecipeSearchBrowseService browseService,
    RecipeSearchRetrievalService retrievalService)
{
    private const int DefaultLimit = 12;
    private const int MaxLimit = 50;

    public async Task<RecipeSearchResponseDto> SearchAsync(RecipeSearchRequestDto dto, CancellationToken ct = default)
    {
        var stopwatch = System.Diagnostics.Stopwatch.StartNew();
        var correlationId = Guid.NewGuid().ToString();
        var configurationVersion = retrievalService.ConfigurationVersion;
        long rerankingDurationMs = 0;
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
        var searchMode = RecipeSearchRanking.ClassifySearchMode(query, concepts, hasEffectiveFilters);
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

        recipesQuery = RecipeSearchPredicate.Apply(recipesQuery, appliedFilters, db, clock.UtcNow, gotoRecipeIds);

        if (!string.IsNullOrWhiteSpace(dto.ContinuationToken))
            return await browseService.ContinueAsync(dto.ContinuationToken, continuationFingerprint, recipesQuery, limit, ct);

        if (searchMode == "discovery")
            return await browseService.BrowseAsync(recipesQuery, appliedFilters, searchMode, limit, continuationFingerprint, dto.WeekOffset, ct);

        if (string.IsNullOrWhiteSpace(semanticQuery) && searchMode == "explicit")
            return await browseService.FilterOnlyAsync(recipesQuery, appliedFilters, limit, continuationFingerprint, ct);

        // 2. Hybrid Retrieval
        var retrieval = await retrievalService.RetrieveAsync(recipesQuery, query, semanticQuery, appliedFilters, gotoRecipeIds, ct);
        if (retrieval.FailureClass is not null)
        {
            telemetry.Emit(SearchTelemetryEvents.SearchFallbackServed, new()
            {
                ["correlationId"] = correlationId,
                ["configurationVersion"] = configurationVersion,
                ["failureClass"] = retrieval.FailureClass
            });
        }

        var candidates = retrieval.Candidates;
        if (searchMode == "explicit" && !string.IsNullOrWhiteSpace(query))
            candidates = RecipeSearchRanking.ApplyIngredientOverlapScoring(candidates, query);

        // 3. Strict-mode ordering. Discovery returns above through its separately personalized browse pipeline.
        var finalCandidates = RecipeSearchRanking.OrderStrictCandidates(candidates, searchMode, appliedFilters);
        var reportStatuses = await browseService.GetReportStatusesAsync(finalCandidates.Select(candidate => candidate.Recipe.Id), ct);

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
            ResultPath = retrieval.ResultPath
        };

        var remainingResults = resultsList
            .Skip(limit)
            .Select(candidate => RecipeSearchRanking.MapResult(candidate, reportStatuses))
            .ToList();
        if (remainingResults.Count > 0)
            response.NextCursor = browseService.StoreRanked(continuationFingerprint, remainingResults, response);

        stopwatch.Stop();
        var coverage = await retrievalService.GetIndexCoverageAsync(ct);
        telemetry.Emit(SearchTelemetryEvents.SearchCompleted, new()
        {
            ["correlationId"] = correlationId,
            ["configurationVersion"] = configurationVersion,
            ["mode"] = searchMode,
            ["resultPath"] = response.ResultPath,
            ["servingPath"] = RecipeSearchRanking.GetTelemetryPath(response.ResultPath),
            ["latencyPopulation"] = RecipeSearchRanking.GetLatencyPopulation(response.ResultPath),
            ["failureClass"] = retrieval.FailureClass ?? "none",
            ["resultCount"] = results.Count,
            ["topPickPresent"] = response.TopPick is not null,
            ["durationMs"] = stopwatch.ElapsedMilliseconds,
            ["lexicalDurationMs"] = retrieval.LexicalDurationMs,
            ["semanticAttemptDurationMs"] = retrieval.SemanticAttemptDurationMs,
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
}

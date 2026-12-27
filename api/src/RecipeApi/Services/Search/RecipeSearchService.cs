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
        var builtInFocuses = concepts
            .Where(RecipeFocusClassifier.IsBuiltInFocus)
            .Select(concept => concept.ToLowerInvariant())
            .Distinct(StringComparer.Ordinal)
            .ToArray();
        var customConcepts = concepts
            .Where(concept => !RecipeFocusClassifier.IsBuiltInFocus(concept))
            .ToArray();
        var normalizedOrder = string.IsNullOrWhiteSpace(dto.Order) ? null : dto.Order.Trim().ToLowerInvariant();
        var semanticQuery = RecipeSearchRanking.CreateSemanticQuery(query, concepts);
        var limit = Math.Clamp(dto.Limit ?? DefaultLimit, 1, MaxLimit);
        var appliedFilters = dto.Filters ?? new RecipeSearchFiltersDto();
        var gotoRecipeIds = appliedFilters.GotoOnly == true
            ? await goToService.GetConfiguredRecipeIdsAsync()
            : null;
        var normalizedFilters = RecipeSearchPredicate.Normalize(appliedFilters);
        var hasEffectiveFilters = normalizedFilters.HasAny;
        var searchMode = RecipeSearchRanking.ClassifySearchMode(query, concepts, hasEffectiveFilters);
        var recoveryGeneration = await db.RecoveryPublications.AsNoTracking().Select(r => (Guid?)r.OperationId).SingleOrDefaultAsync(ct);
        var continuationFingerprint = RecipeSearchRanking.CreateContinuationFingerprint(dto, query, concepts, searchMode, normalizedFilters, normalizedOrder) + ":" + recoveryGeneration;

        telemetry.Emit(SearchTelemetryEvents.SearchRequested, new()
        {
            ["correlationId"] = correlationId,
            ["configurationVersion"] = configurationVersion,
            ["mode"] = searchMode,
            ["hasPlanner"] = dto.WeekOffset is not null,
            ["hasFilters"] = hasEffectiveFilters
        });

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
            return await browseService.BrowseAsync(recipesQuery, appliedFilters, searchMode, limit, continuationFingerprint, dto.WeekOffset, ct, normalizedOrder);

        if (string.IsNullOrWhiteSpace(semanticQuery) && searchMode == "explicit")
            return await browseService.FilterOnlyAsync(recipesQuery, appliedFilters, limit, continuationFingerprint, ct, dto.WeekOffset, normalizedOrder);

        var retrieval = await retrievalService.RetrieveAsync(recipesQuery, query, semanticQuery, appliedFilters, gotoRecipeIds, ct, builtInFocuses, customConcepts);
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

        var finalCandidates = RecipeSearchRanking.OrderStrictCandidates(candidates, searchMode, appliedFilters, normalizedOrder);
        var reportStatuses = await browseService.GetReportStatusesAsync(finalCandidates.Select(candidate => candidate.Recipe.Id), ct);

        var results = finalCandidates
            .Take(limit)
            .Select(candidate => RecipeSearchRanking.MapResult(candidate, reportStatuses))
            .ToList();

        var response = new RecipeSearchResponseDto
        {
            Results = results,
            AppliedFilters = appliedFilters,
            SearchMode = searchMode,
            ResultPath = retrieval.ResultPath
        };

        var remainingResults = finalCandidates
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

using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Models;

namespace RecipeApi.Services;

/// <summary>
/// Handles browse/discovery ranking, filter-only listing, and cursor continuations for recipe search.
/// </summary>
public sealed class RecipeSearchBrowseService(
    IClock clock,
    HistoricalInterestService historicalInterest,
    RecipeDbContext db,
    RecipeSearchContinuationStore continuationStore,
    DeploymentCalendar deploymentCalendar,
    RecipeSearchFilterOptions? filterOptions)
{
    private const string QuickRecipePattern = "^(?:\\s*)(?:pt(?:0h(?:[0-2]?\\d|30)m?|(?:[0-2]?\\d|30)m)|(?:[1-9]|[12]\\d|30)\\s*(?:m|min|mins|minute|minutes))(?:\\s*)$";

    internal string StoreRanked(
        string fingerprint,
        IReadOnlyList<RecipeSearchResultDto> remainingResults,
        RecipeSearchResponseDto response) =>
        continuationStore.StoreRanked(fingerprint, remainingResults, response);

    internal async Task<RecipeSearchResponseDto> ContinueAsync(
        string token,
        string fingerprint,
        IQueryable<Recipe> recipesQuery,
        int limit,
        CancellationToken ct)
    {
        var continuation = continuationStore.Get(token, fingerprint);
        return continuation switch
        {
            RecipeSearchContinuationStore.RankedContinuation ranked => await ContinueRankedAsync(ranked, fingerprint, recipesQuery, limit, ct),
            RecipeSearchContinuationStore.BrowseContinuation browse => await ContinueBrowseAsync(browse, fingerprint, recipesQuery, limit, ct),
            _ => throw new RecipeSearchContinuationExpiredException()
        };
    }

    internal async Task<RecipeSearchResponseDto> BrowseAsync(
        IQueryable<Recipe> recipesQuery,
        RecipeSearchFiltersDto filters,
        string searchMode,
        int limit,
        string fingerprint,
        int? weekOffset,
        CancellationToken ct,
        string? normalizedOrder = null)
    {
        if (normalizedOrder == "alphabetical")
        {
            var alphaRecipes = (await BrowseProjection(ApplyBrowseQuickEligibility(recipesQuery, filters)).ToListAsync(ct))
                .OrderBy(recipe => RecipeSearchRanking.Normalize(recipe.Name), StringComparer.Ordinal)
                .ThenBy(recipe => recipe.Id)
                .ToList();
            var alphaCandidates = RecipeSearchRanking.BuildDefaultCandidates(alphaRecipes);
            var alphaReportStatuses = await GetReportStatusesAsync(alphaCandidates.Select(candidate => candidate.Recipe.Id), ct);
            var alphaResults = alphaCandidates.Take(limit).Select(candidate => RecipeSearchRanking.MapResult(candidate, alphaReportStatuses)).ToList();
            var alphaResponse = new RecipeSearchResponseDto
            {
                Results = alphaResults,
                AppliedFilters = filters,
                SearchMode = searchMode,
                ResultPath = "browse"
            };

            var alphaRemaining = alphaCandidates.Skip(limit).Select(candidate => RecipeSearchRanking.MapResult(candidate, alphaReportStatuses)).ToList();
            if (alphaRemaining.Count > 0)
                alphaResponse.NextCursor = continuationStore.StoreRanked(fingerprint, alphaRemaining, alphaResponse);

            return alphaResponse;
        }

        await using var rankingBoundary = await VotingBoundary.BeginAsync(db, ct);
        var history = await historicalInterest.CaptureAsync(ct);
        var ranked = await GetBrowseRankedRecipesAsync(recipesQuery, filters, weekOffset, history, ct);
        var recipes = ranked.Take(limit + 1).Select(candidate => candidate.Recipe).ToList();
        var candidates = RecipeSearchRanking.BuildDefaultCandidates(recipes);
        var promotionEligibleIds = ranked.Where(candidate => candidate.IsPromotionEligible).Select(candidate => candidate.Recipe.Id).ToHashSet();
        var reportStatuses = await GetReportStatusesAsync(candidates.Select(candidate => candidate.Recipe.Id), ct);
        var results = candidates.Take(limit).Select(candidate => RecipeSearchRanking.MapResult(candidate, reportStatuses, promotionEligibleIds.Contains(candidate.Recipe.Id))).ToList();
        var response = new RecipeSearchResponseDto
        {
            Results = results,
            AppliedFilters = filters,
            SearchMode = searchMode,
            ResultPath = "browse"
        };

        if (candidates.Count > limit && results.Count > 0)
        {
            var last = candidates[limit - 1].Recipe;
            response.NextCursor = continuationStore.StoreBrowse(
                fingerprint,
                new RecipeSearchContinuationStore.BrowsePosition(last.LastCookedDate, last.CreatedAt, last.Id, weekOffset, history.Generation),
                response);
        }

        return response;
    }

    internal async Task<RecipeSearchResponseDto> FilterOnlyAsync(
        IQueryable<Recipe> recipesQuery,
        RecipeSearchFiltersDto filters,
        int limit,
        string fingerprint,
        CancellationToken ct,
        int? weekOffset = null,
        string? normalizedOrder = null)
    {
        if (normalizedOrder == "explore")
        {
            await using var rankingBoundary = await VotingBoundary.BeginAsync(db, ct);
            var history = await historicalInterest.CaptureAsync(ct);
            var ranked = await GetBrowseRankedRecipesAsync(recipesQuery, filters, weekOffset, history, ct);
            var rankedRecipes = ranked.Select(candidate => candidate.Recipe).ToList();
            var rankedCandidates = RecipeSearchRanking.BuildDefaultCandidates(rankedRecipes);
            var promotionEligibleIds = ranked.Where(candidate => candidate.IsPromotionEligible).Select(candidate => candidate.Recipe.Id).ToHashSet();
            var rankedReportStatuses = await GetReportStatusesAsync(rankedCandidates.Select(candidate => candidate.Recipe.Id), ct);
            var rankedResults = rankedCandidates.Take(limit).Select(candidate => RecipeSearchRanking.MapResult(candidate, rankedReportStatuses, promotionEligibleIds.Contains(candidate.Recipe.Id))).ToList();
            var exploreResponse = new RecipeSearchResponseDto
            {
                Results = rankedResults,
                AppliedFilters = filters,
                SearchMode = "explicit",
                ResultPath = "browse"
            };

            var exploreRemaining = rankedCandidates.Skip(limit).Select(candidate => RecipeSearchRanking.MapResult(candidate, rankedReportStatuses, promotionEligibleIds.Contains(candidate.Recipe.Id))).ToList();
            if (exploreRemaining.Count > 0)
                exploreResponse.NextCursor = continuationStore.StoreRanked(fingerprint, exploreRemaining, exploreResponse);

            return exploreResponse;
        }

        var recipes = await BrowseProjection(ApplyBrowseQuickEligibility(recipesQuery, filters)).ToListAsync(ct);
        var orderedRecipes = normalizedOrder == "alphabetical"
            ? recipes
                .OrderBy(recipe => RecipeSearchRanking.Normalize(recipe.Name), StringComparer.Ordinal)
                .ThenBy(recipe => recipe.Id)
                .ToList()
            : filters.NotCookedInLongTime == true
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
        var results = candidates.Take(limit).Select(candidate => RecipeSearchRanking.MapResult(candidate, reportStatuses)).ToList();
        var response = new RecipeSearchResponseDto
        {
            Results = results,
            AppliedFilters = filters,
            SearchMode = "explicit",
            ResultPath = "browse"
        };

        var remaining = candidates.Skip(limit).Select(candidate => RecipeSearchRanking.MapResult(candidate, reportStatuses)).ToList();
        if (remaining.Count > 0)
            response.NextCursor = continuationStore.StoreRanked(fingerprint, remaining, response);

        return response;
    }

    internal async Task<Dictionary<Guid, RecipeImportReportStatus>> GetReportStatusesAsync(IEnumerable<Guid> recipeIds, CancellationToken ct)
    {
        var ids = recipeIds.Distinct().ToArray();
        return ids.Length == 0
            ? []
            : await db.RecipeImportReports.AsNoTracking().Where(report => ids.Contains(report.RecipeId))
                .ToDictionaryAsync(report => report.RecipeId, report => report.Status, ct);
    }

    private async Task<RecipeSearchResponseDto> ContinueRankedAsync(
        RecipeSearchContinuationStore.RankedContinuation continuation,
        string fingerprint,
        IQueryable<Recipe> recipesQuery,
        int limit,
        CancellationToken ct)
    {
        var ids = continuation.Results.Select(result => result.Id).ToArray();
        var eligibleIds = await recipesQuery.Where(recipe => ids.Contains(recipe.Id)).Select(recipe => recipe.Id).ToHashSetAsync(ct);
        var eligible = continuation.Results.Where(result => eligibleIds.Contains(result.Id)).ToList();
        var page = eligible.Take(limit).Select(RecipeSearchContinuationStore.Clone).ToList();
        var response = RecipeSearchContinuationStore.Clone(continuation.Response);
        response.Results = page;
        response.NextCursor = eligible.Count > limit
            ? continuationStore.StoreRanked(fingerprint, eligible.Skip(limit).ToList(), response)
            : null;
        return response;
    }

    private async Task<RecipeSearchResponseDto> ContinueBrowseAsync(
        RecipeSearchContinuationStore.BrowseContinuation continuation,
        string fingerprint,
        IQueryable<Recipe> recipesQuery,
        int limit,
        CancellationToken ct)
    {
        await using var rankingBoundary = await VotingBoundary.BeginAsync(db, ct);
        var history = await historicalInterest.CaptureAsync(ct);
        if (continuation.Position.HistoryGeneration != history.Generation) throw new RecipeSearchContinuationExpiredException();
        var ranked = await GetBrowseRankedRecipesAsync(recipesQuery, continuation.Response.AppliedFilters, continuation.Position.WeekOffset, history, ct);
        var afterPosition = ranked.SkipWhile(candidate => candidate.Recipe.Id != continuation.Position.Id).Skip(1);
        var recipes = afterPosition.Take(limit + 1).Select(candidate => candidate.Recipe).ToList();
        var candidates = RecipeSearchRanking.BuildDefaultCandidates(recipes);
        var promotionEligibleIds = ranked.Where(candidate => candidate.IsPromotionEligible).Select(candidate => candidate.Recipe.Id).ToHashSet();
        var reportStatuses = await GetReportStatusesAsync(candidates.Select(candidate => candidate.Recipe.Id), ct);
        var results = candidates.Take(limit).Select(candidate => RecipeSearchRanking.MapResult(candidate, reportStatuses, promotionEligibleIds.Contains(candidate.Recipe.Id))).ToList();
        var response = RecipeSearchContinuationStore.Clone(continuation.Response);
        response.Results = results;
        response.NextCursor = candidates.Count > limit && results.Count > 0
            ? continuationStore.StoreBrowse(fingerprint, new RecipeSearchContinuationStore.BrowsePosition(candidates[limit - 1].Recipe.LastCookedDate, candidates[limit - 1].Recipe.CreatedAt, candidates[limit - 1].Recipe.Id, continuation.Position.WeekOffset, history.Generation), response)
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
        var now = clock.UtcNow;
        var today = deploymentCalendar.Capture(now).Today;
        var weekOffset = selectedWeekOffset ?? 0;
        var (monday, sunday) = GetWeekBounds(weekOffset, today);
        var intervalStart = today.AddDays(-(filterOptions?.RediscoveryIntervalDays ?? RecipeSearchFilterOptions.DefaultRediscoveryIntervalDays));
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
}

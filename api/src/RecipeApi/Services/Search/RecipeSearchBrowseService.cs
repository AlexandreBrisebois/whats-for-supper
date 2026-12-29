using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Models;

namespace RecipeApi.Services;

public sealed class RecipeSearchBrowseService(
    IClock clock,
    HistoricalInterestService historicalInterest,
    AgentSuggestionService agentSuggestions,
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
            RecipeSearchContinuationStore.PagedContinuation paged => await ContinuePagedAsync(paged, fingerprint, recipesQuery, limit, ct),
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
            var keys = await ReadSortKeysAsync(recipesQuery, filters, ct);
            return await FirstPageAsync(recipesQuery, Alphabetical(keys), filters, searchMode, limit, fingerprint, ct);
        }

        await using var rankingBoundary = await VotingBoundary.BeginAsync(db, ct);
        var history = await historicalInterest.CaptureAsync(ct);
        var suggestions = await agentSuggestions.CaptureSnapshotAsync(ct);
        var ranked = await (await RankedBrowseRowsAsync(recipesQuery, filters, weekOffset, history, suggestions, ct)).Take(limit + 1).ToListAsync(ct);
        var candidates = await HydrateAsync(recipesQuery, ranked.Select(row => row.Id).ToList(), ct);
        var promotionEligibleIds = ranked.Where(row => row.IsPromotionEligible).Select(row => row.Id).ToHashSet();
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
            var suggestions = await agentSuggestions.CaptureSnapshotAsync(ct);
            var ranked = await (await RankedBrowseRowsAsync(recipesQuery, filters, weekOffset, history, suggestions, ct))
                .Select(row => new RecipeSearchContinuationStore.PagedRecipe(row.Id, row.IsPromotionEligible))
                .ToListAsync(ct);
            return await FirstPageAsync(recipesQuery, ranked, filters, "explicit", limit, fingerprint, ct);
        }

        var recipes = await ReadSortKeysAsync(recipesQuery, filters, ct);
        var ordered = normalizedOrder == "alphabetical"
            ? Alphabetical(recipes)
            : Pages(filters.NotCookedInLongTime == true
                ? recipes
                    .OrderBy(recipe => recipe.LastCookedDate)
                    .ThenByDescending(recipe => recipe.CreatedAt)
                    .ThenBy(recipe => RecipeSearchRanking.Normalize(recipe.Name), StringComparer.Ordinal)
                : recipes
                    .OrderByDescending(recipe => recipe.CreatedAt)
                    .ThenBy(recipe => RecipeSearchRanking.Normalize(recipe.Name), StringComparer.Ordinal));
        return await FirstPageAsync(recipesQuery, ordered, filters, "explicit", limit, fingerprint, ct);
    }

    private async Task<List<SortKey>> ReadSortKeysAsync(IQueryable<Recipe> recipesQuery, RecipeSearchFiltersDto filters, CancellationToken ct) =>
        await ApplyBrowseQuickEligibility(recipesQuery, filters)
            .Select(recipe => new SortKey(recipe.Id, recipe.Name, recipe.CreatedAt, recipe.LastCookedDate))
            .ToListAsync(ct);

    private static List<RecipeSearchContinuationStore.PagedRecipe> Alphabetical(IEnumerable<SortKey> keys) =>
        Pages(keys.OrderBy(recipe => RecipeSearchRanking.Normalize(recipe.Name), StringComparer.Ordinal).ThenBy(recipe => recipe.Id));

    private static List<RecipeSearchContinuationStore.PagedRecipe> Pages(IEnumerable<SortKey> keys) =>
        keys.Select(recipe => new RecipeSearchContinuationStore.PagedRecipe(recipe.Id, false)).ToList();

    private async Task<RecipeSearchResponseDto> FirstPageAsync(
        IQueryable<Recipe> recipesQuery,
        IReadOnlyList<RecipeSearchContinuationStore.PagedRecipe> ordered,
        RecipeSearchFiltersDto filters,
        string searchMode,
        int limit,
        string fingerprint,
        CancellationToken ct)
    {
        var response = new RecipeSearchResponseDto
        {
            Results = await MapPageAsync(recipesQuery, ordered.Take(limit).ToList(), ct),
            AppliedFilters = filters,
            SearchMode = searchMode,
            ResultPath = "browse"
        };

        if (ordered.Count > limit)
            response.NextCursor = continuationStore.StorePaged(fingerprint, ordered.Skip(limit).ToList(), response);

        return response;
    }

    private async Task<List<RecipeSearchResultDto>> MapPageAsync(
        IQueryable<Recipe> recipesQuery,
        IReadOnlyList<RecipeSearchContinuationStore.PagedRecipe> page,
        CancellationToken ct)
    {
        var candidates = await HydrateAsync(recipesQuery, page.Select(item => item.Id).ToList(), ct);
        var promoted = page.Where(item => item.IsPromotionEligible).Select(item => item.Id).ToHashSet();
        var reportStatuses = await GetReportStatusesAsync(candidates.Select(candidate => candidate.Recipe.Id), ct);
        return candidates.Select(candidate => RecipeSearchRanking.MapResult(candidate, reportStatuses, promoted.Contains(candidate.Recipe.Id))).ToList();
    }

    private static async Task<List<RankedRecipe>> HydrateAsync(IQueryable<Recipe> recipesQuery, IReadOnlyList<Guid> ids, CancellationToken ct)
    {
        if (ids.Count == 0) return [];
        var wanted = ids.ToArray();
        var recipes = await BrowseProjection(recipesQuery.Where(recipe => wanted.Contains(recipe.Id))).ToDictionaryAsync(recipe => recipe.Id, ct);
        return RecipeSearchRanking.BuildDefaultCandidates(ids.Where(recipes.ContainsKey).Select(id => recipes[id]).ToList());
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

    private async Task<RecipeSearchResponseDto> ContinuePagedAsync(
        RecipeSearchContinuationStore.PagedContinuation continuation,
        string fingerprint,
        IQueryable<Recipe> recipesQuery,
        int limit,
        CancellationToken ct)
    {
        var ids = continuation.Remaining.Select(item => item.Id).ToArray();
        var eligibleIds = await recipesQuery.Where(recipe => ids.Contains(recipe.Id)).Select(recipe => recipe.Id).ToHashSetAsync(ct);
        var eligible = continuation.Remaining.Where(item => eligibleIds.Contains(item.Id)).ToList();
        var response = RecipeSearchContinuationStore.Clone(continuation.Response);
        response.Results = await MapPageAsync(recipesQuery, eligible.Take(limit).ToList(), ct);
        response.NextCursor = eligible.Count > limit
            ? continuationStore.StorePaged(fingerprint, eligible.Skip(limit).ToList(), response)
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
        var suggestions = await agentSuggestions.CaptureSnapshotAsync(ct);
        var ranked = await (await RankedBrowseRowsAsync(recipesQuery, continuation.Response.AppliedFilters, continuation.Position.WeekOffset, history, suggestions, ct))
            .Select(row => new RecipeSearchContinuationStore.PagedRecipe(row.Id, row.IsPromotionEligible))
            .ToListAsync(ct);
        var page = ranked.SkipWhile(item => item.Id != continuation.Position.Id).Skip(1).Take(limit + 1).ToList();
        var candidates = await HydrateAsync(recipesQuery, page.Select(item => item.Id).ToList(), ct);
        var promotionEligibleIds = page.Where(item => item.IsPromotionEligible).Select(item => item.Id).ToHashSet();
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

    private async Task<IQueryable<BrowseRow>> RankedBrowseRowsAsync(
        IQueryable<Recipe> recipesQuery,
        RecipeSearchFiltersDto filters,
        int? selectedWeekOffset,
        HistoricalInterestSnapshot history,
        AgentSuggestionSnapshot suggestions,
        CancellationToken ct)
    {
        var today = deploymentCalendar.Capture(clock.UtcNow).Today;
        var (monday, sunday) = GetWeekBounds(selectedWeekOffset ?? 0, today);
        var intervalStart = today.AddDays(-(filterOptions?.RediscoveryIntervalDays ?? RecipeSearchFilterOptions.DefaultRediscoveryIntervalDays));
        var boostIds = suggestions.OrderedBoosts.Select(b => b.RecipeId).ToArray();
        var blockedIds = (await db.SupperDishes.AsNoTracking()
            .Where(dish => dish.Occurrence != null &&
                ((dish.Occurrence.Date >= today && (dish.Occurrence.Status == CalendarEventStatus.Planned || dish.Occurrence.Status == CalendarEventStatus.Locked || dish.Occurrence.Status == CalendarEventStatus.AwaitingConsensus)) ||
                 (dish.Occurrence.Date >= monday && dish.Occurrence.Date <= sunday && dish.Occurrence.Status == CalendarEventStatus.Cooked)))
            .Select(dish => dish.RecipeId)
            .Distinct()
            .ToListAsync(ct)).ToHashSet();
        var blocked = blockedIds.ToArray();

        var rows =
            from recipe in ApplyBrowseQuickEligibility(recipesQuery, filters)
            join candidateFact in db.RecipeSearchAffinityFacts on recipe.Id equals candidateFact.RecipeId into facts
            from fact in facts.DefaultIfEmpty()
            select new BrowseRow
            {
                Id = recipe.Id,
                CreatedAt = recipe.CreatedAt,
                LastCookedDate = recipe.LastCookedDate,
                IsBoostEligible = boostIds.Contains(recipe.Id) && !blocked.Contains(recipe.Id),
                IsPromotionEligible = !blocked.Contains(recipe.Id)
                    && (boostIds.Contains(recipe.Id) || (fact != null && fact.Affinity > 0 && fact.LastCookedOn != null && fact.LastCookedOn <= intervalStart)),
                Affinity = fact == null ? 0 : fact.Affinity,
                AffinityLastCookedOn = fact == null ? null : fact.LastCookedOn
            };

        return rows
            .OrderByDescending(row => row.IsBoostEligible)
            .ThenBy(suggestions.BoostOrderKey<BrowseRow>(blockedIds))
            .ThenByDescending(row => row.IsPromotionEligible)
            .ThenByDescending(row => row.IsPromotionEligible ? row.Affinity : 0)
            .ThenBy(row => row.IsPromotionEligible ? row.AffinityLastCookedOn : null)
            .ThenBy(row => row.LastCookedDate != null ? 1 : 0)
            .ThenBy(row => row.LastCookedDate)
            .ThenByDescending(history.OrderKey<BrowseRow>())
            .ThenByDescending(row => row.CreatedAt)
            .ThenBy(row => row.Id);
    }

    private sealed class BrowseRow
    {
        public Guid Id { get; init; }
        public DateTimeOffset CreatedAt { get; init; }
        public DateTimeOffset? LastCookedDate { get; init; }
        public bool IsBoostEligible { get; init; }
        public bool IsPromotionEligible { get; init; }
        public int Affinity { get; init; }
        public DateOnly? AffinityLastCookedOn { get; init; }
    }

    private sealed record SortKey(Guid Id, string? Name, DateTimeOffset CreatedAt, DateTimeOffset? LastCookedDate);

    private static (DateOnly Monday, DateOnly Sunday) GetWeekBounds(int weekOffset, DateOnly today)
    {
        var monday = today.AddDays(-((int)today.DayOfWeek + 6) % 7 + weekOffset * 7);
        return (monday, monday.AddDays(6));
    }
}

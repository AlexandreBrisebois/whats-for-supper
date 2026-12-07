using Microsoft.EntityFrameworkCore;
using RecipeApi.Dto;
using RecipeApi.Models;

namespace RecipeApi.Services;

public partial class ScheduleService
{
    public async Task<MoveScheduleResultDto?> MoveScheduleEventAsync(MoveScheduleDto dto, string? excludeConnectionId = null, DateOnly? referenceWeekStartDate = null, CancellationToken ct = default)
    {
        var context = _calendar.Capture(_clock.UtcNow, referenceWeekStartDate);
        var intent = dto.Intent ?? "swap";
        if (intent is not ("swap" or "tomorrow" or "defer"))
            throw new ArgumentException("Intent must be 'swap', 'tomorrow', or 'defer'.");
        if (dto.SourceDisposition != null && (intent != "tomorrow" || dto.SourceDisposition != "order_in"))
            throw new ArgumentException("Source disposition is only supported for Tomorrow Order In.");
        if (dto.SourceNonCooking != null && intent is not ("tomorrow" or "defer"))
            throw new ArgumentException("Source non-cooking disposition is only supported for Tomorrow and defer.");
        if (dto.CookedDisposition != null && intent != "defer")
            throw new ArgumentException("cookedDisposition is only supported for defer.");
        if (intent == "tomorrow")
            return await MoveTomorrowAsync(dto, context, excludeConnectionId, ct);
        if (intent == "defer")
            return await MoveDeferAsync(dto, context, excludeConnectionId, ct);

        if (dto.TargetWeekOffset is { } targetWeekOffset && targetWeekOffset != dto.WeekOffset)
            throw new ArgumentException("Cross-week movement requires intent 'defer' or 'tomorrow'.");
        if (dto.ToIndex is not (>= 0 and <= 6))
            throw new ArgumentException("Swap requires toIndex in 0..6.");
        if (dto.FromIndex is < 0 or > 6)
            throw new ArgumentException("fromIndex must be in 0..6.");

        await using var transaction = await SupperServingsService.BeginAsync(_dbContext, ct);
        var monday = context.WeekStart(dto.WeekOffset);
        var toDate = monday.AddDays(dto.ToIndex.Value);

        var fromDate = dto.FromIndex is { } fromIndex ? monday.AddDays(fromIndex) : (DateOnly?)null;
        if (fromDate is { } explicitSwapFrom && await HasActiveHostingOnDateAsync(explicitSwapFrom, ct))
            throw new TomorrowMoveConflictException("Hosting occasions can only move via Find a new date.");
        if (await HasActiveHostingOnDateAsync(toDate, ct))
            throw new TomorrowMoveConflictException("Hosting occasions can only move via Find a new date.");

        // Prefer the explicit source slot when the client knows it. This avoids moving the wrong
        // event when the same recipe appears multiple times in a week.
        var fromEvent = fromDate is { } explicitFromDate
            ? await _dbContext.CalendarEvents
                .Include(e => e.Dishes)
                .FirstOrDefaultAsync(e => e.Date == explicitFromDate, ct)
            : null;

        // Fallback to recipeId for older clients that do not send fromIndex.
        fromEvent ??= await _dbContext.CalendarEvents
            .Include(e => e.Dishes)
            .FirstOrDefaultAsync(
                e => e.Dishes.Any(d => d.RecipeId == dto.RecipeId && d.Position == 0),
                ct);
        if (fromEvent == null)
        {
            _logger.LogWarning("Move ignored: Recipe {RecipeId} not found in schedule.", dto.RecipeId);
            return null;
        }

        var headlineRecipeId = SupperDishes.Order(fromEvent.Dishes).FirstOrDefault()?.RecipeId;
        if (headlineRecipeId != dto.RecipeId)
        {
            _logger.LogWarning(
                "Move ignored: source slot {FromDate} does not contain recipe {RecipeId}.",
                fromEvent.Date,
                dto.RecipeId);
            return null;
        }

        await SwapInternalAsync(fromEvent.Date, toDate, ct);

        var affected = _dbContext.ChangeTracker.Entries<CalendarEvent>()
            .Where(x => x.State != EntityState.Unchanged)
            .SelectMany(x => new[] { GetMonday(x.Entity.Date), GetMonday(x.OriginalValues.GetValue<DateOnly>(nameof(CalendarEvent.Date))) })
            .Append(monday).Distinct().ToArray();
        await _dbContext.SaveChangesAsync(ct);
        await EnlistSupperWeeksAsync(affected, ct);
        await ScheduleRevisionClock.BumpAsync(_dbContext, ct);
        if (transaction is not null) { await transaction.CommitAsync(ct); await transaction.DisposeAsync(); }
        foreach (var week in affected)
        {
            await RefreshCommittedWeekAsync(week, context, excludeConnectionId);
        }
        return null;
    }

    private async Task<DateOnly> FindFirstAvailableDateAsync(DateOnly startDate, CancellationToken ct)
    {
        for (var date = startDate; ; date = date.AddDays(1))
        {
            if (await HasActiveHostingOnDateAsync(date, ct)) continue;
            if (!await _dbContext.CalendarEvents.AnyAsync(e => e.Date == date, ct)) return date;
        }
    }

    private async Task SwapInternalAsync(DateOnly fromDate, DateOnly toDate, CancellationToken ct = default)
    {
        var fromEvent = await _dbContext.CalendarEvents
            .Include(e => e.Dishes)
            .ThenInclude(d => d.Recipe)
            .FirstOrDefaultAsync(e => e.Date == fromDate, ct);
        var toEvent = await _dbContext.CalendarEvents
            .Include(e => e.Dishes)
            .ThenInclude(d => d.Recipe)
            .FirstOrDefaultAsync(e => e.Date == toDate, ct);

        if (fromEvent != null && (await IsActiveHostingEntryAsync(fromEvent.Id, ct) || await HasActiveHostingOnDateAsync(fromDate, ct)))
            throw new TomorrowMoveConflictException("Hosting occasions can only move via Find a new date.");
        if (toEvent != null && (await IsActiveHostingEntryAsync(toEvent.Id, ct) || await HasActiveHostingOnDateAsync(toDate, ct)))
            throw new TomorrowMoveConflictException("Hosting occasions can only move via Find a new date.");

        if (fromEvent != null && toEvent != null)
        {
            _logger.LogInformation("Swapping recipes between {From} and {To}", fromDate, toDate);
            await SupperDishes.SwapDishesAsync(_dbContext, fromEvent, toEvent, ct);
            SwapPreparation(fromEvent, toEvent);
            (fromEvent.VoteCount, toEvent.VoteCount) = (toEvent.VoteCount, fromEvent.VoteCount);
            (fromEvent.Status, toEvent.Status) = (toEvent.Status, fromEvent.Status);
            (fromEvent.NonCookingKind, toEvent.NonCookingKind) = (toEvent.NonCookingKind, fromEvent.NonCookingKind);
            (fromEvent.NonCookingLabel, toEvent.NonCookingLabel) = (toEvent.NonCookingLabel, fromEvent.NonCookingLabel);
        }
        else if (fromEvent != null)
        {
            fromEvent.Date = toDate;
        }
        else if (toEvent != null)
        {
            toEvent.Date = fromDate;
        }
    }

    public async Task<List<ScheduleRecipeDto>> FillTheGapAsync(int weekOffset = 0, DateOnly? referenceWeekStartDate = null)
    {
        await using var rankingBoundary = await VotingBoundary.BeginAsync(_dbContext);
        var history = await _historicalInterest.CaptureAsync();
        var context = _calendar.Capture(_clock.UtcNow, referenceWeekStartDate);
        var monday = context.WeekStart(weekOffset);
        var sunday = monday.AddDays(6);

        var assignedIds = await _dbContext.SupperDishes
            .Where(d => d.Occurrence != null && d.Occurrence.Date >= monday && d.Occurrence.Date <= sunday)
            .Select(d => d.RecipeId)
            .ToHashSetAsync();

        var results = await _dbContext.RecipeMatches
            .Join(_dbContext.Recipes, m => m.RecipeId, r => r.Id, (m, r) => new { Match = m, Recipe = r })
            .Where(x => !assignedIds.Contains(x.Recipe.Id) && x.Recipe.IsReady && !x.Recipe.CookedSuppressed)
            .OrderBy(x => x.Recipe.LastCookedDate == null ? 0 : 1)
            .ThenBy(x => x.Recipe.LastCookedDate)
            .ThenByDescending(x => x.Match.LikeCount)
            .ThenBy(x => x.Recipe.Id)
            .Take(5)
            .ToListAsync();

        var dtos = results
            .Select(x => new ScheduleRecipeDto(
                x.Recipe.Id,
                x.Recipe.Name,
                $"/api/recipes/{x.Recipe.Id}/hero",
                x.Match.LikeCount,
                RecipeService.DeserializeIngredients(x.Recipe.Ingredients),
                x.Recipe.Description,
                x.Recipe.TotalTime))
            .ToList();

        if (dtos.Count < 5 && history.Counts.Count > 0)
        {
            var historicalIds = history.Counts.Keys.ToArray();
            var used = dtos.Select(x => x.Id).ToArray();
            var historical = await _dbContext.Recipes
                .Where(r => r.IsReady && !r.CookedSuppressed && historicalIds.Contains(r.Id) && !used.Contains(r.Id) && !assignedIds.Contains(r.Id))
                .OrderBy(r => r.LastCookedDate == null ? 0 : 1).ThenBy(r => r.LastCookedDate).ThenBy(r => r.Id)
                .Take(5 - dtos.Count).ToListAsync();
            dtos.AddRange(historical.Select(r => new ScheduleRecipeDto(r.Id, r.Name, $"/api/recipes/{r.Id}/hero", null,
                RecipeService.DeserializeIngredients(r.Ingredients), r.Description, r.TotalTime)));
        }

        if (dtos.Count < 5)
        {
            var remaining = 5 - dtos.Count;
            var usedIds = dtos.Select(x => x.Id).ToHashSet();

            var fallback = await _dbContext.DiscoveryRecipes
                .Where(r => !usedIds.Contains(r.Id) && !assignedIds.Contains(r.Id))
                .Where(r => !_dbContext.Recipes.Any(recipe => recipe.Id == r.Id && recipe.CookedSuppressed))
                .OrderBy(r => r.LastCookedDate == null ? 0 : 1)
                .ThenBy(r => r.LastCookedDate)
                .ThenByDescending(r => r.VoteCount)
                .ThenBy(r => r.Id)
                .Take(remaining)
                .ToListAsync();

            dtos.AddRange(fallback
                .Select(dr => new ScheduleRecipeDto(
                    dr.Id,
                    dr.Name,
                    $"/api/recipes/{dr.Id}/hero",
                    null,
                    RecipeService.DeserializeIngredients(dr.Ingredients),
                    dr.Description,
                    dr.TotalTime)));
        }

        return dtos;
    }

}

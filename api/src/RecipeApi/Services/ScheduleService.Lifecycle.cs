using System.Data;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Models;

namespace RecipeApi.Services;

public partial class ScheduleService
{
    public async Task FinalizeOverdueMealsAsync(CancellationToken ct = default)
    {
        var context = _calendar.Capture(_clock.UtcNow);
        var today = context.Today;
        var overdue = await _dbContext.CalendarEvents
            .Include(e => e.Dishes)
            .Where(e => e.Date < today
                && e.Dishes.Any()
                && (e.Status == CalendarEventStatus.Planned || e.Status == CalendarEventStatus.Locked))
            .ToListAsync(ct);
        if (overdue.Count == 0) return;

        var recipeIds = new HashSet<Guid>();
        foreach (var @event in overdue)
        {
            @event.Status = CalendarEventStatus.Cooked;
            var supperMidnightUtc = new DateTimeOffset(@event.Date.ToDateTime(TimeOnly.MinValue), TimeSpan.Zero);
            foreach (var dish in @event.Dishes)
            {
                if (dish.PreparedOn is null)
                {
                    dish.PreparedOn = @event.Date;
                    dish.PreparedAtUtc = supperMidnightUtc;
                }
                recipeIds.Add(dish.RecipeId);
            }
        }
        await SaveChangesAndRecalculateLastCookedDatesAsync(recipeIds, ct);

        foreach (var monday in overdue.Select(e => GetMonday(e.Date)).Distinct())
        {
            var offset = GetWeekOffset(monday, context);
            await _publisher.PublishWeekUpdatedAsync(await ReadScheduleAsync(offset, context));
        }
    }

    private Task RecalculateLastCookedDateAsync(Guid recipeId, CancellationToken ct, DateTimeOffset? observedLegacyCookingAt = null) =>
        RecalculateLastCookedDateAsync(_dbContext, recipeId, ct, observedLegacyCookingAt);

    internal static async Task RecalculateLastCookedDateAsync(RecipeDbContext dbContext, Guid recipeId, CancellationToken ct, DateTimeOffset? observedLegacyCookingAt = null)
    {
        var recipe = await dbContext.Recipes.FindAsync([recipeId], ct);
        if (recipe is null) return;
        var latest = await dbContext.SupperDishes
            .Where(d => d.RecipeId == recipeId
                && d.Occurrence!.Status != CalendarEventStatus.Skipped
                && (d.Occurrence.Status == CalendarEventStatus.Cooked
                    || (d.PreparedAtUtc != null && d.Occurrence.Dishes.Count > 1)))
            .Select(d => new { Date = d.PreparedOn ?? d.Occurrence!.Date, d.PreparedAtUtc })
            .ToListAsync(ct);
        // An explicit legacy action still means its captured instant, not a calendar-date
        // inference. Only a later observed preparation may protect newer history from it.
        recipe.LastCookedDate = observedLegacyCookingAt is { } observed
            ? latest.Select(e => e.PreparedAtUtc).Append(observed).Max()
            : latest.Select(e => (DateTimeOffset?)(e.PreparedAtUtc ?? new DateTimeOffset(e.Date.ToDateTime(TimeOnly.MinValue), TimeSpan.Zero))).Max();
    }

    private Task SaveChangesAndRecalculateLastCookedDatesAsync(IEnumerable<Guid> recipeIds, CancellationToken ct) =>
        SaveChangesAndRecalculateLastCookedDatesAsync(_dbContext, recipeIds, ct);

    internal static async Task SaveChangesAndRecalculateLastCookedDatesAsync(RecipeDbContext dbContext, IEnumerable<Guid> recipeIds, CancellationToken ct)
    {
        await using var transaction = dbContext.Database.IsRelational() && dbContext.Database.CurrentTransaction is null
            ? await dbContext.Database.BeginTransactionAsync(ct) : null;
        await dbContext.SaveChangesAsync(ct);

        foreach (var recipeId in recipeIds.Distinct())
            await RecalculateLastCookedDateAsync(dbContext, recipeId, ct);

        await dbContext.SaveChangesAsync(ct);
        if (transaction is not null)
        {
            await ScheduleRevisionClock.BumpAsync(dbContext, ct);
            await transaction.CommitAsync(ct);
        }
    }

    public async Task<bool> ValidateDayAsync(string dateStr, ValidationDto dto, string? excludeConnectionId = null)
    {
        var context = _calendar.Capture(_clock.UtcNow);
        var plan = dto.NonCooking;
        if (dto.ReplaceRecipe == true && (dto.Status != 3 || plan == null))
            throw new ArgumentException("Replacing a recipe requires status 3 and a valid non-cooking plan.");
        if (plan != null)
        {
            if (dto.Status != 3)
                throw new ArgumentException("Choose a valid non-cooking plan; messages must contain at most 80 characters and custom messages are required.");
            plan = NormalizeNonCookingPlan(plan, allowMystery: dto.ReplaceRecipe != true);
        }
        // Ordinary legacy writes must inspect preparation under the same calendar lock as
        // guarded preparation. Keep typed non-cooking validation's existing Serializable policy.
        await using var transaction = dto.NonCooking is null
            ? await SupperServingsService.BeginAsync(_dbContext, CancellationToken.None)
            : _dbContext.Database.IsRelational()
                ? await _dbContext.Database.BeginTransactionAsync(System.Data.IsolationLevel.Serializable)
                : null;
        async Task CommitPrimaryAsync()
        {
            if (transaction is null) return;
            await transaction.CommitAsync();
            await transaction.DisposeAsync();
        }
        var date = DateOnly.Parse(dateStr);
        var @event = await _dbContext.CalendarEvents
            .Include(e => e.Dishes)
            .ThenInclude(d => d.Recipe)
            .FirstOrDefaultAsync(e => e.Date == date);

        HostingOccasion? hostingOccasion = null;
        if (@event != null)
        {
            hostingOccasion = await GetActiveHostingOccasionAsync(@event.Id);
            if (hostingOccasion is not null)
            {
                if (!string.Equals(hostingOccasion.Status, "chosen", StringComparison.Ordinal))
                    throw new NonCookingPlanConflictException("Open hosting occasions cannot be validated or marked non-cooking.");
                if (dto.Status == 3 || dto.NonCooking != null || dto.ReplaceRecipe == true)
                    throw new NonCookingPlanConflictException("Hosting occasions cannot be replaced with a non-cooking plan.");
            }
        }

        if (plan != null && @event != null)
        {
            if (dto.ReplaceRecipe == true)
            {
                if (@event.PreparedAtUtc is not null || @event.Status is CalendarEventStatus.Cooked or CalendarEventStatus.AwaitingConsensus)
                    throw new NonCookingPlanConflictException("This day’s plan changed. Refresh it before marking it as non-cooking.");
            }
            else if (@event.Dishes.Count > 0 || SupperPlan.From(@event) is not (NotCookingPlan or MysteryPlan))
            {
                throw new NonCookingPlanConflictException("This day’s plan changed. Refresh it before marking it as non-cooking.");
            }
        }

        if (dto.Status == 2 && dto.RecipeId is { } cookedRecipeId)
        {
            var cookedRecipe = await _dbContext.Recipes.FirstOrDefaultAsync(r => r.Id == cookedRecipeId && r.DeletedAt == null)
                ?? throw new KeyNotFoundException("Recipe not found");
            // Cooking an unscheduled recipe must not complete another recipe's meal.
            var matchesScheduledDish = @event is not null && @event.Dishes.Any(d => d.RecipeId == cookedRecipeId);
            if (!matchesScheduledDish)
            {
                await RecalculateLastCookedDateAsync(cookedRecipe.Id, CancellationToken.None, context.CapturedAtUtc);
                await _dbContext.SaveChangesAsync();
                await CommitPrimaryAsync();
                await _publisher.PublishFillTheGapInvalidatedAsync(GetWeekOffset(GetMonday(date), context), GetMonday(date), excludeConnectionId);
                return false;
            }
        }

        if (@event == null)
        {
            if (dto.Status == 3) // Ordered In / Skipped — no recipe required
            {
                var newEvent = new CalendarEvent
                {
                    Id = Guid.NewGuid(),
                    Date = date,
                    Status = CalendarEventStatus.Skipped,
                    NonCookingKind = plan?.Kind,
                    NonCookingLabel = plan?.CustomLabel,
                };
                _dbContext.CalendarEvents.Add(newEvent);
                long createdRevision;
                try
                {
                    await _dbContext.SaveChangesAsync();
                    createdRevision = await ScheduleRevisionClock.BumpAsync(_dbContext);
                    await CommitPrimaryAsync();
                }
                catch (DbUpdateException ex) when (plan != null && ex.InnerException is Npgsql.PostgresException { SqlState: "23505" or "40001" })
                {
                    _dbContext.Entry(newEvent).State = EntityState.Detached;
                    throw new NonCookingPlanConflictException("This day’s plan changed. Refresh it before retrying.");
                }
                _logger.LogInformation("Created ordered-in CalendarEvent for date {Date} with no recipe", date);

                var createdPlan = SupperPlan.From(newEvent);
                await _publisher.PublishSlotUpdatedAsync(date, dto.Status, createdPlan, excludeConnectionId, newEvent.Id, createdRevision);
                return false;
            }
            throw new Exception("No meal planned for this date");
        }

        if (@event.PreparedAtUtc is not null)
        {
            var matchesPreparedDish = dto.RecipeId is null || @event.Dishes.Any(d => d.RecipeId == dto.RecipeId);
            if (dto.Status == 2 && matchesPreparedDish) return true;
            throw new NonCookingPlanConflictException("An already prepared supper cannot be changed through legacy completion.");
        }
        var oldStatus = @event.Status;
        var replacedRecipe = dto.ReplaceRecipe == true && plan != null && @event.Dishes.Count > 0;
        IReadOnlyList<Guid> clearedPreparedRecipes = [];
        @event.Status = (CalendarEventStatus)dto.Status;
        if (plan != null)
        {
            if (dto.ReplaceRecipe == true)
            {
                clearedPreparedRecipes = SupperDishes.ClearDishes(_dbContext, @event);
                @event.VoteCount = 0;
            }
            @event.NonCookingKind = plan.Kind;
            @event.NonCookingLabel = plan.CustomLabel;
        }
        else if (dto.Status != 3)
        {
            @event.NonCookingKind = null;
            @event.NonCookingLabel = null;
        }

        // Consensus Purge (Global Purge #2)
        if (oldStatus == CalendarEventStatus.AwaitingConsensus && @event.Status == CalendarEventStatus.Locked)
        {
            var consensusHeadlineId = SupperDishes.Order(@event.Dishes).FirstOrDefault()?.RecipeId;
            _logger.LogInformation("Consensus Purge #2: Recipe {RecipeId} reached consensus, purging votes", consensusHeadlineId);
            if (consensusHeadlineId is { } recipeId)
            {
                var votesToPurge = await _dbContext.RecipeVotes.Where(v => v.RecipeId == recipeId).ToListAsync();
                _dbContext.RecipeVotes.RemoveRange(votesToPurge);
            }
        }

        if (dto.Status == 2) // 2 = Cooked
        {
            var cookedDishIds = @event.Dishes.Select(d => d.RecipeId).Distinct().ToList();
            foreach (var cookedDishId in cookedDishIds)
            {
                await RecalculateLastCookedDateAsync(cookedDishId, CancellationToken.None, context.CapturedAtUtc);
                _logger.LogInformation("Updated LastCookedDate for recipe {RecipeId}", cookedDishId);
            }
        }

        long updatedRevision;
        try
        {
            await _dbContext.SaveChangesAsync();
            if (clearedPreparedRecipes.Count > 0)
            {
                foreach (var clearedRecipeId in clearedPreparedRecipes)
                    await RecalculateLastCookedDateAsync(clearedRecipeId, CancellationToken.None);
                await _dbContext.SaveChangesAsync();
            }
            updatedRevision = await ScheduleRevisionClock.BumpAsync(_dbContext);
            await CommitPrimaryAsync();
        }
        catch (DbUpdateException ex) when (plan != null && ex.InnerException is Npgsql.PostgresException { SqlState: "40001" })
        {
            throw new NonCookingPlanConflictException("This day’s plan changed. Refresh it before retrying.");
        }

        var updatedPlan = hostingOccasion is not null
            ? await BuildHostingPlanAsync(hostingOccasion, @event)
            : SupperPlan.From(@event);

        await _publisher.PublishSlotUpdatedAsync(date, dto.Status, updatedPlan, excludeConnectionId, @event.Id, updatedRevision);
        if (replacedRecipe)
        {
            var monday = GetMonday(date);
            await RefreshCommittedWeekAsync(monday, context, excludeConnectionId);
        }
        return dto.Status == 2;
    }

    private async Task<bool> RefreshCommittedWeekAsync(DateOnly monday, DeploymentCalendarContext context, string? excludeConnectionId)
    {
        var complete = true;
        var workflowId = _dbContext.WeeklyPlans.Local.SingleOrDefault(x => x.WeekStartDate == monday)?.ServingRefreshWorkflowId;
        try { await _groceryRecomputeService.RecomputeForWeekAsync(monday, CancellationToken.None, context); }
        catch (Exception ex)
        {
            complete = false;
            try
            {
                if (workflowId is { } ownedJob) await projectionInvalidation.MarkFailedAsync(monday, ownedJob, CancellationToken.None);
            }
            catch (Exception statusEx) { _logger.LogWarning(statusEx, "Plan committed; refresh failure status could not be persisted for {Week}", monday); }
            _logger.LogWarning(ex, "Plan committed; grocery refresh failed for {Week}", monday);
        }
        try { await _publisher.PublishWeekUpdatedAsync(await ReadScheduleAsync(GetWeekOffset(monday, context), context), excludeConnectionId); }
        catch (Exception ex) { complete = false; _logger.LogWarning(ex, "Plan committed; schedule publication failed for {Week}", monday); }
        return complete;
    }

    internal static NonCookingPlanDto NormalizeNonCookingPlan(NonCookingPlanDto plan, bool allowMystery)
    {
        var label = plan.CustomLabel?.Trim();
        var validKind = plan.Kind is "order_in" or "eating_out" or "custom" || (allowMystery && plan.Kind == "mystery");
        if (!validKind ||
            (plan.Kind == "mystery"
                ? plan.CustomLabel != null
                : (plan.Kind == "custom" && string.IsNullOrWhiteSpace(label)) || (label?.EnumerateRunes().Count() ?? 0) > 80))
            throw new ArgumentException("Choose a valid non-cooking plan; messages must contain at most 80 characters and custom messages are required.");
        return plan with { CustomLabel = string.IsNullOrWhiteSpace(label) ? null : label };
    }

}

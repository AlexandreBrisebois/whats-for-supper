using System.Data;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Infrastructure;
using RecipeApi.Models;

namespace RecipeApi.Services;

public class ScheduleLifecycleService(
    RecipeDbContext dbContext,
    ILogger<ScheduleLifecycleService> logger,
    IScheduleEventPublisher publisher,
    IClock clock,
    DeploymentCalendar calendar,
    ScheduleWeekRefreshService weekRefresh)
{
    public async Task FinalizeOverdueMealsAsync(CancellationToken ct = default)
    {
        var context = calendar.Capture(clock.UtcNow);
        var today = context.Today;
        var overdue = await dbContext.CalendarEvents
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
        await ScheduleHelpers.SaveChangesAndRecalculateLastCookedDatesAsync(dbContext, recipeIds, ct);

        foreach (var monday in overdue.Select(e => ScheduleHelpers.GetMonday(e.Date)).Distinct())
            await weekRefresh.PublishWeekUpdatedAsync(monday, context);
    }

    public async Task<bool> ValidateDayAsync(string dateStr, ValidationDto dto, string? excludeConnectionId = null)
    {
        var context = calendar.Capture(clock.UtcNow);
        var plan = dto.NonCooking;
        if (dto.ReplaceRecipe == true && (dto.Status != 3 || plan == null))
            throw new ArgumentException("Replacing a recipe requires status 3 and a valid non-cooking plan.");
        if (plan != null)
        {
            if (dto.Status != 3)
                throw new ArgumentException("Choose a valid non-cooking plan; messages must contain at most 80 characters and custom messages are required.");
            plan = ScheduleHelpers.NormalizeNonCookingPlan(plan, allowMystery: dto.ReplaceRecipe != true);
        }
        // Ordinary legacy writes must inspect preparation under the same calendar lock as
        // guarded preparation. Keep typed non-cooking validation's existing Serializable policy.
        await using var transaction = dto.NonCooking is null
            ? await SupperServingsService.BeginAsync(dbContext, CancellationToken.None)
            : dbContext.Database.IsRelational()
                ? await dbContext.Database.BeginTransactionAsync(IsolationLevel.Serializable)
                : null;
        async Task CommitPrimaryAsync()
        {
            if (transaction is null) return;
            await transaction.CommitAsync();
            await transaction.DisposeAsync();
        }
        var date = DateOnly.Parse(dateStr);
        var @event = await dbContext.CalendarEvents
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
            var cookedRecipe = await dbContext.Recipes.FirstOrDefaultAsync(r => r.Id == cookedRecipeId && r.DeletedAt == null)
                ?? throw new KeyNotFoundException("Recipe not found");
            // Cooking an unscheduled recipe must not complete another recipe's meal.
            var matchesScheduledDish = @event is not null && @event.Dishes.Any(d => d.RecipeId == cookedRecipeId);
            if (!matchesScheduledDish)
            {
                await ScheduleHelpers.RecalculateLastCookedDateAsync(dbContext, cookedRecipe.Id, CancellationToken.None, context.CapturedAtUtc);
                await dbContext.SaveChangesAsync();
                await CommitPrimaryAsync();
                var mondayForDate = ScheduleHelpers.GetMonday(date);
                await publisher.PublishFillTheGapInvalidatedAsync(ScheduleHelpers.GetWeekOffset(mondayForDate, context), mondayForDate, excludeConnectionId);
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
                dbContext.CalendarEvents.Add(newEvent);
                long createdRevision;
                try
                {
                    await dbContext.SaveChangesAsync();
                    createdRevision = await ScheduleRevisionClock.BumpAsync(dbContext);
                    await CommitPrimaryAsync();
                }
                catch (DbUpdateException ex) when (plan != null && ex.InnerException is Npgsql.PostgresException { SqlState: "23505" or "40001" })
                {
                    dbContext.Entry(newEvent).State = EntityState.Detached;
                    throw new NonCookingPlanConflictException("This day’s plan changed. Refresh it before retrying.");
                }
                logger.LogInformation("Created ordered-in CalendarEvent for date {Date} with no recipe", date);

                var createdPlan = SupperPlan.From(newEvent);
                await publisher.PublishSlotUpdatedAsync(date, dto.Status, createdPlan, excludeConnectionId, newEvent.Id, createdRevision);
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
                clearedPreparedRecipes = SupperDishes.ClearDishes(dbContext, @event);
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
            logger.LogInformation("Consensus Purge #2: Recipe {RecipeId} reached consensus, purging votes", consensusHeadlineId);
            if (consensusHeadlineId is { } recipeId)
            {
                var votesToPurge = await dbContext.RecipeVotes.Where(v => v.RecipeId == recipeId).ToListAsync();
                dbContext.RecipeVotes.RemoveRange(votesToPurge);
            }
        }

        if (dto.Status == 2) // 2 = Cooked
        {
            var cookedDishIds = @event.Dishes.Select(d => d.RecipeId).Distinct().ToList();
            foreach (var cookedDishId in cookedDishIds)
            {
                await ScheduleHelpers.RecalculateLastCookedDateAsync(dbContext, cookedDishId, CancellationToken.None, context.CapturedAtUtc);
                logger.LogInformation("Updated LastCookedDate for recipe {RecipeId}", cookedDishId);
            }
        }

        long updatedRevision;
        try
        {
            await dbContext.SaveChangesAsync();
            if (clearedPreparedRecipes.Count > 0)
            {
                foreach (var clearedRecipeId in clearedPreparedRecipes)
                    await ScheduleHelpers.RecalculateLastCookedDateAsync(dbContext, clearedRecipeId, CancellationToken.None);
                await dbContext.SaveChangesAsync();
            }
            updatedRevision = await ScheduleRevisionClock.BumpAsync(dbContext);
            await CommitPrimaryAsync();
        }
        catch (DbUpdateException ex) when (plan != null && ex.InnerException is Npgsql.PostgresException { SqlState: "40001" })
        {
            throw new NonCookingPlanConflictException("This day’s plan changed. Refresh it before retrying.");
        }

        var updatedPlan = hostingOccasion is not null
            ? await BuildHostingPlanAsync(hostingOccasion, @event)
            : SupperPlan.From(@event);

        await publisher.PublishSlotUpdatedAsync(date, dto.Status, updatedPlan, excludeConnectionId, @event.Id, updatedRevision);
        if (replacedRecipe)
        {
            var monday = ScheduleHelpers.GetMonday(date);
            await weekRefresh.RefreshCommittedWeekAsync(monday, context, excludeConnectionId);
        }
        return dto.Status == 2;
    }

    private Task<HostingOccasion?> GetActiveHostingOccasionAsync(Guid scheduleEntryId, CancellationToken ct = default) =>
        dbContext.HostingOccasions.AsNoTracking()
            .SingleOrDefaultAsync(h => h.ScheduleEntryId == scheduleEntryId && h.Status != "cancelled", ct);

    private async Task<SupperPlanDto> BuildHostingPlanAsync(HostingOccasion occasion, CalendarEvent? entry, CancellationToken ct = default)
    {
        var liveMembers = await dbContext.FamilyMembers.AsNoTracking().ToDictionaryAsync(m => m.Id, ct);
        var liveRecipeIds = await dbContext.Recipes.AsNoTracking().Select(r => r.Id).ToHashSetAsync(ct);
        return HostingProjection.ToPlanDto(occasion, entry, liveMembers, liveRecipeIds);
    }
}

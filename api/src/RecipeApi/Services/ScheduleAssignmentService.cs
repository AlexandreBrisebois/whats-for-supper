using Microsoft.EntityFrameworkCore;
using Npgsql;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Infrastructure;
using RecipeApi.Models;

namespace RecipeApi.Services;

public sealed class AssignmentConflictException(string message) : Exception(message);
public sealed class RemovalConflictException(string message) : Exception(message);

/// <summary>
/// Handles recipe assignment, Sunday displacement, and expected-token removal on the supper calendar.
/// </summary>
public sealed class ScheduleAssignmentService(
    RecipeDbContext dbContext,
    ILogger<ScheduleAssignmentService> logger,
    IScheduleEventPublisher publisher,
    GroceryRecomputeService groceryRecomputeService,
    IClock clock,
    DeploymentCalendar calendar,
    SupperProjectionInvalidation projectionInvalidation,
    ScheduleReadService scheduleRead)
{
    private async Task AssignEmptySupperAsync(Guid recipeId, DateOnly date, DateOnly monday)
    {
        try
        {
            if (await dbContext.CalendarEvents.AnyAsync(e => e.Date == date && e.MealSlot == 0))
                throw new AssignmentConflictException("That supper slot changed. Review your plan before saving.");
            await ScheduleService.EnsureWeekPlanExistsAsync(dbContext, clock, logger, monday);
            var assignedRecipe = await dbContext.Recipes.SingleOrDefaultAsync(r => r.Id == recipeId);
            var createdEvent = new CalendarEvent
            {
                Id = Guid.NewGuid(),
                Date = date,
                MealSlot = 0,
                Status = CalendarEventStatus.Planned,
            };
            dbContext.CalendarEvents.Add(createdEvent);
            if (assignedRecipe is not null)
            {
                await SupperDishes.SetSingleDishAsync(dbContext, createdEvent, assignedRecipe, CancellationToken.None);
            }
            else
            {
                var fallbackDish = new SupperDish
                {
                    OccurrenceId = createdEvent.Id,
                    RecipeId = recipeId,
                    Role = "main",
                    Position = 0,
                };
                createdEvent.Dishes.Add(fallbackDish);
                dbContext.SupperDishes.Add(fallbackDish);
            }
            await dbContext.SaveChangesAsync();
        }
        catch (Exception ex) when (IsAssignmentRace(ex))
        {
            dbContext.ChangeTracker.Clear();
            throw new AssignmentConflictException("That supper slot changed. Review your plan before saving.");
        }
    }

    private static bool IsAssignmentRace(Exception ex)
    {
        var pg = ex as PostgresException;
        return pg is { SqlState: PostgresErrorCodes.SerializationFailure or PostgresErrorCodes.DeadlockDetected }
            || pg is
            {
                SqlState: PostgresErrorCodes.UniqueViolation,
                ConstraintName: "calendar_events_date_slot_unique" or "weekly_plans_week_start_date_key"
            }
            || (ex.InnerException is not null && IsAssignmentRace(ex.InnerException));
    }

    public async Task<DisplacedRecipeDto?> AssignRecipeAsync(AssignScheduleDto dto, string? excludeConnectionId = null, DateOnly? referenceWeekStartDate = null)
    {
        var context = calendar.Capture(clock.UtcNow, referenceWeekStartDate);
        var monday = context.WeekStart(dto.WeekOffset);
        var date = monday.AddDays(dto.DayIndex);

        await using var transaction = await SupperServingsService.BeginAsync(dbContext, CancellationToken.None);
        DisplacedRecipeDto? displaced = null;
        var lostPreparedRecipes = new HashSet<Guid>();
        if (dto.RequireEmpty)
        {
            if (referenceWeekStartDate is null || dto.DayIndex is < 0 or > 6)
                throw new ArgumentException("Guarded assignment requires an explicit target.");
            await AssignEmptySupperAsync(dto.RecipeId, date, monday);
        }
        else
        {
            await ScheduleService.EnsureWeekPlanExistsAsync(dbContext, clock, logger, monday);

            var assignedRecipe = await dbContext.Recipes.SingleOrDefaultAsync(r => r.Id == dto.RecipeId);
            var existingEvent = await dbContext.CalendarEvents
                .Include(e => e.Dishes)
                .ThenInclude(d => d.Recipe)
                .FirstOrDefaultAsync(e => e.Date == date);

            if (await ScheduleService.HasActiveHostingOnDateAsync(dbContext, date))
                throw new AssignmentConflictException("This date holds a hosting occasion. Cancel or move it first.");
            if (existingEvent != null)
            {
                if (await ScheduleService.IsActiveHostingEntryAsync(dbContext, existingEvent.Id))
                    throw new AssignmentConflictException("This date holds a hosting occasion. Cancel or move it first.");

                foreach (var dish in existingEvent.Dishes.Where(d => d.PreparedAtUtc is not null || existingEvent.Status == CalendarEventStatus.Cooked))
                    lostPreparedRecipes.Add(dish.RecipeId);
                ScheduleService.ClearPreparation(existingEvent);
                // Sunday (dayIndex 6) displacement: carry the evicted supper (all dishes) forward to next week Monday
                // (skipping any Monday hosting day) rather than silently dropping it.
                var existingHeadline = SupperDishes.Order(existingEvent.Dishes).FirstOrDefault();
                if (existingHeadline is not null && dto.DayIndex == 6)
                {
                    var targetDate = context.WeekStart(dto.WeekOffset + 1);
                    while (await ScheduleService.HasActiveHostingOnDateAsync(dbContext, targetDate))
                        targetDate = targetDate.AddDays(1);

                    var targetMonday = ScheduleService.GetMonday(targetDate);
                    var targetWeekOffset = GetWeekOffset(targetMonday, context);
                    var targetDayIndex = targetDate.DayNumber - targetMonday.DayNumber;
                    await ScheduleService.EnsureWeekPlanExistsAsync(dbContext, clock, logger, targetMonday);

                    var targetSlot = await dbContext.CalendarEvents
                        .Include(e => e.Dishes)
                        .FirstOrDefaultAsync(e => e.Date == targetDate);

                    if (targetSlot != null)
                    {
                        var clearedTargetPrepared = SupperDishes.ClearDishes(dbContext, targetSlot);
                        foreach (var id in clearedTargetPrepared) lostPreparedRecipes.Add(id);
                        ScheduleService.ClearPreparation(targetSlot);
                        await dbContext.SaveChangesAsync();
                        SupperDishes.MoveDishesToNewEntry(dbContext, existingEvent, targetSlot, preservePrepared: false);
                        targetSlot.Status = CalendarEventStatus.Planned;
                        targetSlot.NonCookingKind = null;
                        targetSlot.NonCookingLabel = null;
                    }
                    else
                    {
                        var carriedEvent = new CalendarEvent
                        {
                            Id = Guid.NewGuid(),
                            Date = targetDate,
                            Status = CalendarEventStatus.Planned
                        };
                        dbContext.CalendarEvents.Add(carriedEvent);
                        SupperDishes.MoveDishesToNewEntry(dbContext, existingEvent, carriedEvent, preservePrepared: false);
                    }

                    displaced = new DisplacedRecipeDto(
                        existingHeadline.RecipeId,
                        existingHeadline.Recipe?.Name,
                        targetWeekOffset,
                        targetDayIndex);
                }

                SupperDishes.ClearDishes(dbContext, existingEvent);
                await dbContext.SaveChangesAsync();
                existingEvent.Status = CalendarEventStatus.Planned;
                existingEvent.NonCookingKind = null;
                existingEvent.NonCookingLabel = null;
                if (assignedRecipe is not null)
                {
                    await SupperDishes.SetSingleDishAsync(dbContext, existingEvent, assignedRecipe, CancellationToken.None);
                }
                else
                {
                    var fallbackDish = new SupperDish
                    {
                        OccurrenceId = existingEvent.Id,
                        RecipeId = dto.RecipeId,
                        Role = "main",
                        Position = 0,
                    };
                    existingEvent.Dishes.Add(fallbackDish);
                    dbContext.SupperDishes.Add(fallbackDish);
                }
            }
            else
            {
                var createdEvent = new CalendarEvent
                {
                    Id = Guid.NewGuid(),
                    Date = date,
                    Status = CalendarEventStatus.Planned
                };
                dbContext.CalendarEvents.Add(createdEvent);
                if (assignedRecipe is not null)
                {
                    await SupperDishes.SetSingleDishAsync(dbContext, createdEvent, assignedRecipe, CancellationToken.None);
                }
                else
                {
                    var fallbackDish = new SupperDish
                    {
                        OccurrenceId = createdEvent.Id,
                        RecipeId = dto.RecipeId,
                        Role = "main",
                        Position = 0,
                    };
                    createdEvent.Dishes.Add(fallbackDish);
                    dbContext.SupperDishes.Add(fallbackDish);
                }
            }

            await ScheduleService.SaveChangesAndRecalculateLastCookedDatesAsync(dbContext, lostPreparedRecipes, CancellationToken.None);
        }

        var affected = displaced is null
            ? new[] { monday }
            : new[] { monday, context.WeekStart(displaced.MovedToWeekOffset) }.Distinct().ToArray();
        await EnlistSupperWeeksAsync(affected, CancellationToken.None);
        await ScheduleRevisionClock.BumpAsync(dbContext);
        if (transaction is not null) { await transaction.CommitAsync(); await transaction.DisposeAsync(); }
        foreach (var week in affected)
            await RefreshCommittedWeekAsync(week, context, excludeConnectionId);
        try { await publisher.PublishFillTheGapInvalidatedAsync(dto.WeekOffset, monday, excludeConnectionId); }
        catch (Exception ex) { logger.LogWarning(ex, "Assignment committed; suggestion publication failed for {Week}", monday); }
        return displaced;
    }

    private async Task<CalendarEvent> RemoveExpectedSupperAsync(DateOnly date, string token)
    {
        try
        {
            var entry = await dbContext.CalendarEvents.AsNoTracking()
                .Include(e => e.Dishes)
                .SingleOrDefaultAsync(e => e.Date == date && e.MealSlot == 0);
            if (entry is null || ScheduleService.PlanToken(entry) != token)
                throw new RemovalConflictException("That supper plan changed. Refresh it before removing it.");
            if (await ScheduleService.IsActiveHostingEntryAsync(dbContext, entry.Id))
                throw new RemovalConflictException("Hosting occasions cannot be removed from the planner directly; cancel the hosting occasion instead.");
            // A scoped service may already track an older read. Compare persisted fields,
            // then replace only that tracked instance before deleting the matching entry.
            var tracked = dbContext.CalendarEvents.Local.FirstOrDefault(e => e.Id == entry.Id);
            if (tracked is not null) dbContext.Entry(tracked).State = EntityState.Detached;
            foreach (var trackedDish in dbContext.SupperDishes.Local.Where(d => d.OccurrenceId == entry.Id).ToArray())
                dbContext.Entry(trackedDish).State = EntityState.Detached;
            var recalcIds = entry.Dishes
                .Where(d => entry.Status == CalendarEventStatus.Cooked || d.PreparedAtUtc is not null)
                .Select(d => d.RecipeId)
                .ToHashSet();
            if (entry.Dishes.Count > 0)
                dbContext.SupperDishes.RemoveRange(entry.Dishes.ToArray());
            dbContext.CalendarEvents.Remove(entry);
            await dbContext.SaveChangesAsync();
            if (recalcIds.Count > 0)
            {
                foreach (var recipeId in recalcIds)
                    await ScheduleService.RecalculateLastCookedDateAsync(dbContext, recipeId, CancellationToken.None);
                await dbContext.SaveChangesAsync();
            }
            return entry;
        }
        catch (Exception ex) when (IsAssignmentRace(ex))
        {
            dbContext.ChangeTracker.Clear();
            throw new RemovalConflictException("That supper plan changed. Refresh it before removing it.");
        }
    }

    public async Task RemoveRecipeAsync(DateOnly date, string? excludeConnectionId = null, string? expectedPlanToken = null)
    {
        var context = calendar.Capture(clock.UtcNow);
        await using var transaction = await SupperServingsService.BeginAsync(dbContext, CancellationToken.None);
        var @event = expectedPlanToken is null
            ? await dbContext.CalendarEvents
                .Include(e => e.Dishes)
                .FirstOrDefaultAsync(e => e.Date == date)
            : await RemoveExpectedSupperAsync(date, expectedPlanToken);
        if (@event != null)
        {
            if (expectedPlanToken is null && await ScheduleService.IsActiveHostingEntryAsync(dbContext, @event.Id))
                throw new RemovalConflictException("Hosting occasions cannot be removed from the planner directly; cancel the hosting occasion instead.");

            var monday = ScheduleService.GetMonday(date);
            var weekOffset = GetWeekOffset(monday, context);

            if (expectedPlanToken is null)
            {
                var recalcIds = @event.Dishes
                    .Where(d => @event.Status == CalendarEventStatus.Cooked || d.PreparedAtUtc is not null)
                    .Select(d => d.RecipeId)
                    .ToHashSet();
                if (@event.Dishes.Count > 0)
                    dbContext.SupperDishes.RemoveRange(@event.Dishes.ToArray());
                dbContext.CalendarEvents.Remove(@event);
                if (recalcIds.Count > 0)
                    await ScheduleService.SaveChangesAndRecalculateLastCookedDatesAsync(dbContext, recalcIds, CancellationToken.None);
                else
                    await dbContext.SaveChangesAsync();
            }
            await EnlistSupperWeeksAsync([monday], CancellationToken.None);
            await ScheduleRevisionClock.BumpAsync(dbContext);
            if (transaction is not null) { await transaction.CommitAsync(); await transaction.DisposeAsync(); }
            logger.LogInformation("Removed recipe from date {Date}", date);

            await RefreshCommittedWeekAsync(monday, context, excludeConnectionId);
            try { await publisher.PublishFillTheGapInvalidatedAsync(weekOffset, monday, excludeConnectionId); }
            catch (Exception ex) { logger.LogWarning(ex, "Removal committed; suggestion publication failed for {Week}", monday); }
        }
    }

    private async Task EnlistSupperWeeksAsync(IEnumerable<DateOnly> weeks, CancellationToken ct)
    {
        var mondays = weeks.Distinct().Order().ToArray();
        var usual = await SupperServingsService.ReadUsualAsync(dbContext, ct);
        await SupperServingsService.MaterializeInheritedAsync(dbContext, clock, calendar, usual.Count, ct, mondays, preserveOverrides: false);
        await projectionInvalidation.EnlistWeeksAsync(mondays, ct);
    }

    private async Task<bool> RefreshCommittedWeekAsync(DateOnly monday, DeploymentCalendarContext context, string? excludeConnectionId)
    {
        var complete = true;
        var workflowId = dbContext.WeeklyPlans.Local.SingleOrDefault(x => x.WeekStartDate == monday)?.ServingRefreshWorkflowId;
        try { await groceryRecomputeService.RecomputeForWeekAsync(monday, CancellationToken.None, context); }
        catch (Exception ex)
        {
            complete = false;
            try
            {
                if (workflowId is { } ownedJob) await projectionInvalidation.MarkFailedAsync(monday, ownedJob, CancellationToken.None);
            }
            catch (Exception statusEx) { logger.LogWarning(statusEx, "Plan committed; refresh failure status could not be persisted for {Week}", monday); }
            logger.LogWarning(ex, "Plan committed; grocery refresh failed for {Week}", monday);
        }
        try { await publisher.PublishWeekUpdatedAsync(await scheduleRead.ReadScheduleAsync(GetWeekOffset(monday, context), context), excludeConnectionId); }
        catch (Exception ex) { complete = false; logger.LogWarning(ex, "Plan committed; schedule publication failed for {Week}", monday); }
        return complete;
    }

    private int GetWeekOffset(DateOnly monday, DeploymentCalendarContext context) =>
        (monday.DayNumber - context.ReferenceWeekStartDate.DayNumber) / 7;
}

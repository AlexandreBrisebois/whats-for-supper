using Microsoft.EntityFrameworkCore;
using Npgsql;
using RecipeApi.Dto;
using RecipeApi.Models;

namespace RecipeApi.Services;

public sealed class AssignmentConflictException(string message) : Exception(message);

public partial class ScheduleService
{
    private async Task AssignEmptySupperAsync(Guid recipeId, DateOnly date, DateOnly monday)
    {
        try
        {
            if (await _dbContext.CalendarEvents.AnyAsync(e => e.Date == date && e.MealSlot == 0))
                throw new AssignmentConflictException("That supper slot changed. Review your plan before saving.");
            await EnsureWeekPlanExistsAsync(monday);
            var assignedRecipe = await _dbContext.Recipes.SingleOrDefaultAsync(r => r.Id == recipeId);
            var createdEvent = new CalendarEvent
            {
                Id = Guid.NewGuid(),
                Date = date,
                MealSlot = 0,
                Status = CalendarEventStatus.Planned,
            };
            _dbContext.CalendarEvents.Add(createdEvent);
            if (assignedRecipe is not null)
            {
                await SupperDishes.SetSingleDishAsync(_dbContext, createdEvent, assignedRecipe, CancellationToken.None);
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
                _dbContext.SupperDishes.Add(fallbackDish);
            }
            await _dbContext.SaveChangesAsync();
        }
        catch (Exception ex) when (IsAssignmentRace(ex))
        {
            _dbContext.ChangeTracker.Clear();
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
        var context = _calendar.Capture(_clock.UtcNow, referenceWeekStartDate);
        var monday = context.WeekStart(dto.WeekOffset);
        var date = monday.AddDays(dto.DayIndex);

        await using var transaction = await SupperServingsService.BeginAsync(_dbContext, CancellationToken.None);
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
            await EnsureWeekPlanExistsAsync(monday);

            var assignedRecipe = await _dbContext.Recipes.SingleOrDefaultAsync(r => r.Id == dto.RecipeId);
            var existingEvent = await _dbContext.CalendarEvents
                .Include(e => e.Dishes)
                .ThenInclude(d => d.Recipe)
                .FirstOrDefaultAsync(e => e.Date == date);

            if (await HasActiveHostingOnDateAsync(date))
                throw new AssignmentConflictException("This date holds a hosting occasion. Cancel or move it first.");
            if (existingEvent != null)
            {
                if (await IsActiveHostingEntryAsync(existingEvent.Id))
                    throw new AssignmentConflictException("This date holds a hosting occasion. Cancel or move it first.");

                foreach (var dish in existingEvent.Dishes.Where(d => d.PreparedAtUtc is not null || existingEvent.Status == CalendarEventStatus.Cooked))
                    lostPreparedRecipes.Add(dish.RecipeId);
                ClearPreparation(existingEvent);
                // Sunday (dayIndex 6) displacement: carry the evicted supper (all dishes) forward to next week Monday
                // (skipping any Monday hosting day) rather than silently dropping it.
                var existingHeadline = SupperDishes.Order(existingEvent.Dishes).FirstOrDefault();
                if (existingHeadline is not null && dto.DayIndex == 6)
                {
                    var targetDate = context.WeekStart(dto.WeekOffset + 1);
                    while (await HasActiveHostingOnDateAsync(targetDate))
                        targetDate = targetDate.AddDays(1);

                    var targetMonday = GetMonday(targetDate);
                    var targetWeekOffset = GetWeekOffset(targetMonday, context);
                    var targetDayIndex = targetDate.DayNumber - targetMonday.DayNumber;
                    await EnsureWeekPlanExistsAsync(targetMonday);

                    var targetSlot = await _dbContext.CalendarEvents
                        .Include(e => e.Dishes)
                        .FirstOrDefaultAsync(e => e.Date == targetDate);

                    if (targetSlot != null)
                    {
                        var clearedTargetPrepared = SupperDishes.ClearDishes(_dbContext, targetSlot);
                        foreach (var id in clearedTargetPrepared) lostPreparedRecipes.Add(id);
                        ClearPreparation(targetSlot);
                        await _dbContext.SaveChangesAsync();
                        SupperDishes.MoveDishesToNewEntry(_dbContext, existingEvent, targetSlot, preservePrepared: false);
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
                        _dbContext.CalendarEvents.Add(carriedEvent);
                        SupperDishes.MoveDishesToNewEntry(_dbContext, existingEvent, carriedEvent, preservePrepared: false);
                    }

                    displaced = new DisplacedRecipeDto(
                        existingHeadline.RecipeId,
                        existingHeadline.Recipe?.Name,
                        targetWeekOffset,
                        targetDayIndex);
                }

                SupperDishes.ClearDishes(_dbContext, existingEvent);
                await _dbContext.SaveChangesAsync();
                existingEvent.Status = CalendarEventStatus.Planned;
                existingEvent.NonCookingKind = null;
                existingEvent.NonCookingLabel = null;
                if (assignedRecipe is not null)
                {
                    await SupperDishes.SetSingleDishAsync(_dbContext, existingEvent, assignedRecipe, CancellationToken.None);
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
                    _dbContext.SupperDishes.Add(fallbackDish);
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
                _dbContext.CalendarEvents.Add(createdEvent);
                if (assignedRecipe is not null)
                {
                    await SupperDishes.SetSingleDishAsync(_dbContext, createdEvent, assignedRecipe, CancellationToken.None);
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
                    _dbContext.SupperDishes.Add(fallbackDish);
                }
            }

            await SaveChangesAndRecalculateLastCookedDatesAsync(lostPreparedRecipes, CancellationToken.None);

        }

        var affected = displaced is null
            ? new[] { monday }
            : new[] { monday, context.WeekStart(displaced.MovedToWeekOffset) }.Distinct().ToArray();
        await EnlistSupperWeeksAsync(affected, CancellationToken.None);
        await ScheduleRevisionClock.BumpAsync(_dbContext);
        if (transaction is not null) { await transaction.CommitAsync(); await transaction.DisposeAsync(); }
        foreach (var week in affected)
            await RefreshCommittedWeekAsync(week, context, excludeConnectionId);
        try { await _publisher.PublishFillTheGapInvalidatedAsync(dto.WeekOffset, monday, excludeConnectionId); }
        catch (Exception ex) { _logger.LogWarning(ex, "Assignment committed; suggestion publication failed for {Week}", monday); }
        return displaced;
    }

}

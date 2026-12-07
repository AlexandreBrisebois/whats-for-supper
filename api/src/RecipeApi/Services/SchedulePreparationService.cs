using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Infrastructure;
using RecipeApi.Models;

namespace RecipeApi.Services;

public sealed class PreparationConflictException() : Exception("This supper or its quantities changed. Review the current plan before preparing it.");

/// <summary>
/// Handles cooking-mode supper preparation commits and last-cooked recalculation.
/// </summary>
public sealed class SchedulePreparationService(
    RecipeDbContext dbContext,
    ILogger<SchedulePreparationService> logger,
    IScheduleEventPublisher publisher,
    IClock clock,
    DeploymentCalendar calendar,
    ScheduleReadService scheduleRead)
{
    public async Task<PrepareSupperResultDto> PrepareSupperAsync(DateOnly date, PrepareSupperRequestDto body, string? excludeConnectionId, CancellationToken ct)
    {
        if (body.ExpectedOccurrenceId == Guid.Empty || body.RecipeId == Guid.Empty || !ScheduleService.IsRemovalToken(body.ExpectedPlanToken)
            || body.ExpectedServingVersion is not { Length: 64 } || body.ExpectedServingVersion.Any(c => !char.IsAsciiHexDigitUpper(c)))
            throw new ArgumentException("Capture a valid saved supper and its displayed quantities.");
        var context = calendar.Capture(clock.UtcNow);
        PrepareSupperResultDto result;
        await using (var transaction = await SupperServingsService.BeginAsync(dbContext, ct))
        {
            var entry = await dbContext.CalendarEvents
                .Include(x => x.Dishes)
                .SingleOrDefaultAsync(x => x.Date == date && x.MealSlot == 0, ct);
            if (entry is null || entry.Id != body.ExpectedOccurrenceId) throw new PreparationConflictException();

            var dish = entry.Dishes.SingleOrDefault(d => d.RecipeId == body.RecipeId)
                ?? throw new PreparationConflictException();

            var storedSupperPrep = ScheduleService.Preparation(entry);
            var existingDishPrep = dish is { PreparedOn: { } dOn, PreparedAtUtc: { } dAt }
                ? new DishPreparationDto(dOn, dAt)
                : null;

            // Already-prepared dish: idempotent reply without writing, bumping revision, or publishing.
            if (existingDishPrep is not null)
            {
                if (entry.Dishes.Count <= 1 && storedSupperPrep is not null && storedSupperPrep.ServingVersion != body.ExpectedServingVersion)
                    throw new PreparationConflictException();
                return new(entry.Id, body.RecipeId, date, existingDishPrep, true, storedSupperPrep);
            }

            if (entry.Status is not (CalendarEventStatus.Planned or CalendarEventStatus.Locked)) throw new PreparationConflictException();
            if (ScheduleService.PreparationPlanToken(entry) != body.ExpectedPlanToken) throw new PreparationConflictException();
            var recipe = await dbContext.Recipes.SingleOrDefaultAsync(x => x.Id == body.RecipeId && x.DeletedAt == null, ct) ?? throw new PreparationConflictException();
            var row = await dbContext.SupperServings.AsNoTracking().SingleOrDefaultAsync(x => x.Date == date, ct);
            var usual = (await SupperServingsService.ReadUsualAsync(dbContext, ct)).Count;
            var target = SupperServingsService.Effective(row, usual, date, context.Today, entry);
            var lines = SupperIngredientProjection.Read(recipe, target);
            if (SupperProjectionInputs.DatedVersion(recipe, date, "assigned", entry.Id, target, lines) != body.ExpectedServingVersion) throw new PreparationConflictException();

            dish.PreparedOn = context.Today;
            dish.PreparedAtUtc = context.CapturedAtUtc;

            if (entry.Dishes.All(d => d.PreparedOn is not null && d.PreparedAtUtc is not null))
            {
                entry.PreparedOn = context.Today;
                entry.PreparedAtUtc = context.CapturedAtUtc;
                entry.PreparedServings = target;
                entry.PreparedOriginalServings = recipe.Servings;
                entry.PreparationPlanToken = body.ExpectedPlanToken;
                entry.PreparationServingVersion = body.ExpectedServingVersion;
                entry.Status = CalendarEventStatus.Cooked;
            }

            await ScheduleService.SaveChangesAndRecalculateLastCookedDatesAsync(dbContext, [recipe.Id], ct);
            await ScheduleRevisionClock.BumpAsync(dbContext, ct);
            if (transaction is not null) await transaction.CommitAsync(ct);
            result = new(entry.Id, recipe.Id, date, new DishPreparationDto(dish.PreparedOn.Value, dish.PreparedAtUtc.Value), false, ScheduleService.Preparation(entry));
        }
        // The persisted receipt is authoritative; a publication failure cannot undo it.
        var monday = ScheduleService.GetMonday(date);
        var weekOffset = (monday.DayNumber - context.ReferenceWeekStartDate.DayNumber) / 7;
        try { await publisher.PublishWeekUpdatedAsync(await scheduleRead.ReadScheduleAsync(weekOffset, context), excludeConnectionId); }
        catch (Exception ex) { logger.LogWarning(ex, "Supper preparation committed; publication unavailable for {Date}", date); }
        return result;
    }
}

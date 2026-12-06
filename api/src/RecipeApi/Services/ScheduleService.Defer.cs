using Microsoft.EntityFrameworkCore;
using RecipeApi.Dto;
using RecipeApi.Models;

namespace RecipeApi.Services;

public partial class ScheduleService
{
    private async Task<MoveScheduleResultDto> MoveDeferAsync(
        MoveScheduleDto dto,
        DeploymentCalendarContext context,
        string? excludeConnectionId,
        CancellationToken ct)
    {
        if (dto.CookedDisposition is not (null or "reset" or "preserve"))
            throw new ArgumentException("cookedDisposition must be 'reset' or 'preserve'.");

        var sourceNonCooking = dto.SourceNonCooking is not null
            ? NormalizeNonCookingPlan(dto.SourceNonCooking, allowMystery: false)
            : null;

        DateOnly sourceDate;
        if (dto.SourceDate is { } explicitSourceDate)
        {
            sourceDate = explicitSourceDate;
        }
        else if (dto.FromIndex is >= 0 and <= 6)
        {
            sourceDate = context.WeekStart(dto.WeekOffset).AddDays(dto.FromIndex.Value);
        }
        else
        {
            throw new ArgumentException("Defer requires an exact sourceDate or fromIndex in 0..6.");
        }

        var targetWeekOffset = dto.TargetWeekOffset ?? 1;
        var nextWeekStart = context.WeekStart(targetWeekOffset);

        DateOnly sourceMonday;
        DateOnly destinationDate;
        DateOnly destinationMonday;
        DateOnly[] mondays;
        string recipeName;

        await using (var transaction = await SupperServingsService.BeginAsync(_dbContext, ct))
        {
            var source = await _dbContext.CalendarEvents
                .Include(e => e.Dishes)
                .ThenInclude(d => d.Recipe)
                .SingleOrDefaultAsync(e => e.Date == sourceDate && e.MealSlot == 0, ct);
            if (await HasActiveHostingOnDateAsync(sourceDate, ct) || (source is not null && await IsActiveHostingEntryAsync(source.Id, ct)))
                throw new DeferScheduleConflictException("Hosting occasions can only move via Find a new date.");
            var sourceHeadline = source is null ? null : SupperDishes.Order(source.Dishes).FirstOrDefault();
            var sourceHeadlineId = sourceHeadline?.RecipeId;
            if (source is null || sourceHeadlineId != dto.RecipeId)
                throw new KeyNotFoundException("The scheduled recipe was not found on the requested source date.");

            if (source.Status == CalendarEventStatus.AwaitingConsensus)
                throw new DeferScheduleConflictException("Meals awaiting consensus cannot be deferred.");

            var orderedDishes = SupperDishes.Order(source.Dishes);

            sourceMonday = GetMonday(source.Date);
            destinationDate = await FindFirstAvailableDateAsync(nextWeekStart, ct);
            destinationMonday = GetMonday(destinationDate);
            // Validate destination week range before any write.
            context.WeekStart(GetWeekOffset(destinationMonday, context)).AddDays(6);

            var voteCount = source.VoteCount;
            var wasCooked = source.Status == CalendarEventStatus.Cooked;
            var preparedDishRecipeIds = source.Dishes
                .Where(d => d.PreparedAtUtc is not null)
                .Select(d => d.RecipeId)
                .Distinct()
                .ToList();
            var hasAnyPrepared = wasCooked || preparedDishRecipeIds.Count > 0;
            var preservePrepared = hasAnyPrepared && dto.CookedDisposition == "preserve";
            var preserveCooked = wasCooked && preservePrepared;
            var headlineName = orderedDishes.FirstOrDefault()?.Recipe?.Name ?? "meal";
            var extraDishCount = Math.Max(0, orderedDishes.Count - 1);
            recipeName = extraDishCount switch
            {
                0 => headlineName,
                1 => $"{headlineName} + 1 dish",
                _ => $"{headlineName} + {extraDishCount} dishes",
            };

            var recalcIds = new HashSet<Guid>();
            if (hasAnyPrepared && !preservePrepared)
            {
                foreach (var id in preparedDishRecipeIds) recalcIds.Add(id);
                if (wasCooked)
                {
                    foreach (var dish in source.Dishes) recalcIds.Add(dish.RecipeId);
                    recalcIds.Add(dto.RecipeId);
                }
            }

            if (!await _dbContext.WeeklyPlans.AnyAsync(p => p.WeekStartDate == destinationMonday, ct))
            {
                _dbContext.WeeklyPlans.Add(new WeeklyPlan
                {
                    CreatedAt = _clock.UtcNow,
                    Id = Guid.NewGuid(),
                    WeekStartDate = destinationMonday,
                    Status = WeeklyPlanStatus.Draft
                });
            }

            if (sourceNonCooking is not null || source.Status == CalendarEventStatus.Skipped)
            {
                var destinationEvent = new CalendarEvent
                {
                    Id = Guid.NewGuid(),
                    Date = destinationDate,
                    Status = preserveCooked ? CalendarEventStatus.Cooked : CalendarEventStatus.Planned,
                    VoteCount = voteCount
                };
                if (preserveCooked) CopyPreparation(source, destinationEvent);

                _dbContext.CalendarEvents.Add(destinationEvent);
                SupperDishes.MoveDishesToNewEntry(_dbContext, source, destinationEvent, preservePrepared);
                source.Status = CalendarEventStatus.Skipped;
                ClearPreparation(source);
                if (sourceNonCooking is not null)
                {
                    source.VoteCount = 0;
                    source.NonCookingKind = sourceNonCooking.Kind;
                    source.NonCookingLabel = sourceNonCooking.CustomLabel;
                }
            }
            else
            {
                source.Date = destinationDate;
                if (!preservePrepared)
                {
                    source.Status = CalendarEventStatus.Planned;
                    ClearPreparation(source);
                    foreach (var dish in source.Dishes)
                    {
                        dish.PreparedOn = null;
                        dish.PreparedAtUtc = null;
                    }
                }
            }

            await SaveChangesAndRecalculateLastCookedDatesAsync(recalcIds, ct);

            mondays = new[] { sourceMonday, destinationMonday }.Distinct().ToArray();
            await EnlistSupperWeeksAsync(mondays, ct);
            await ScheduleRevisionClock.BumpAsync(_dbContext, ct);
            if (transaction is not null) await transaction.CommitAsync(ct);
        }

        // Follow-ups cannot undo a committed deferral. Run them independently after transaction disposal.
        var complete = true;
        foreach (var monday in mondays)
            complete &= await RefreshCommittedWeekAsync(monday, context, excludeConnectionId);

        var offsetFromCurrent = GetWeekOffset(destinationMonday, context);
        var spillPrefix = destinationMonday > nextWeekStart ? "Next week is full. " : string.Empty;
        return new MoveScheduleResultDto(
            $"{spillPrefix}Moved {recipeName} to {destinationDate:dddd, MMMM d}.",
            Moved: true,
            SourceDate: sourceDate,
            DestinationDate: destinationDate,
            AffectedWeekStartDates: mondays,
            RefreshComplete: complete,
            ScheduledWeekOffset: offsetFromCurrent);
    }
}

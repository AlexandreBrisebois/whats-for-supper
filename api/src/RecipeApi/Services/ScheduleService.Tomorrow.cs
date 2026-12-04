using Microsoft.EntityFrameworkCore;
using Npgsql;
using RecipeApi.Dto;
using RecipeApi.Models;

namespace RecipeApi.Services;

public partial class ScheduleService
{
    private async Task<MoveScheduleResultDto> MoveTomorrowAsync(
        MoveScheduleDto dto, DeploymentCalendarContext context, string? excludeConnectionId, CancellationToken ct)
    {
        if (dto.FromIndex is not (>= 0 and <= 6) || dto.ToIndex is not (>= 0 and <= 6))
            throw new ArgumentException("Tomorrow requires an exact supper source.");
        var sourceNonCooking = dto.SourceNonCooking is not null
            ? NormalizeNonCookingPlan(dto.SourceNonCooking, allowMystery: false)
            : dto.SourceDisposition == "order_in"
                ? new NonCookingPlanDto("order_in")
                : null;
        var sourceDate = context.WeekStart(dto.WeekOffset).AddDays(dto.FromIndex.Value);
        var destination = sourceDate.AddDays(1);
        if (context.WeekStart(dto.TargetWeekOffset ?? dto.WeekOffset).AddDays(dto.ToIndex.Value) != destination)
            throw new ArgumentException("Tomorrow must target the next calendar day.");
        var affected = new SortedSet<DateOnly> { GetMonday(sourceDate), GetMonday(destination) };
        await using var transaction = await SupperServingsService.BeginAsync(_dbContext, ct);
        try
        {
            var source = await _dbContext.CalendarEvents
                .Include(e => e.Dishes)
                .ThenInclude(d => d.Recipe)
                .SingleOrDefaultAsync(e => e.Date == sourceDate && e.MealSlot == 0, ct);
            var sourceHeadlineId = source is null
                ? (Guid?)null
                : SupperDishes.Order(source.Dishes).FirstOrDefault()?.RecipeId;
            if (source is null || sourceHeadlineId != dto.RecipeId)
                throw new TomorrowMoveConflictException("That meal changed. Refresh your plan before moving it.");
            static void CheckMovable(CalendarEvent entry)
            {
                if (entry.Status == CalendarEventStatus.Cooked)
                    throw new TomorrowMoveConflictException("A cooked meal blocks this move. Your plan has not changed.");
                if (entry.Status == CalendarEventStatus.AwaitingConsensus)
                    throw new TomorrowMoveConflictException("A meal is still awaiting the family’s choice. Your plan has not changed.");
            }
            CheckMovable(source);
            var chain = new List<CalendarEvent>();
            var emptyDate = destination;
            while (true)
            {
                var entry = await _dbContext.CalendarEvents.SingleOrDefaultAsync(e => e.Date == emptyDate && e.MealSlot == 0, ct);
                if (entry is null) break;
                CheckMovable(entry);
                chain.Add(entry);
                emptyDate = emptyDate.AddDays(1);
            }
            // Validate the final week range before any write, including DateOnly's upper boundary.
            context.WeekStart(GetWeekOffset(GetMonday(emptyDate), context)).AddDays(6);
            foreach (var entry in chain)
            {
                affected.Add(GetMonday(entry.Date));
                affected.Add(GetMonday(entry.Date.AddDays(1)));
            }
            foreach (var monday in affected) await EnsureWeekPlanExistsAsync(monday);
            // Flush from the empty end so PostgreSQL's immediate date/slot uniqueness remains true.
            foreach (var entry in chain.AsEnumerable().Reverse())
            {
                ct.ThrowIfCancellationRequested();
                entry.Date = entry.Date.AddDays(1);
                await _dbContext.SaveChangesAsync(ct);
            }
            if (sourceNonCooking is not null || source.Status == CalendarEventStatus.Skipped)
            {
                var destinationEvent = new CalendarEvent
                {
                    Id = Guid.NewGuid(),
                    Date = destination,
                    Status = CalendarEventStatus.Planned,
                    MealSlot = source.MealSlot,
                    VoteCount = source.VoteCount,
                };
                _dbContext.CalendarEvents.Add(destinationEvent);
                SupperDishes.MoveDishesToNewEntry(_dbContext, source, destinationEvent, preservePrepared: true);
                SupperDishes.ClearDishes(_dbContext, source);
                source.VoteCount = 0;
                source.Status = CalendarEventStatus.Skipped;
                if (sourceNonCooking is not null)
                { source.NonCookingKind = sourceNonCooking.Kind; source.NonCookingLabel = sourceNonCooking.CustomLabel; }
            }
            else source.Date = destination;
            await _dbContext.SaveChangesAsync(ct);
            await EnlistSupperWeeksAsync(affected, ct);
            await ScheduleRevisionClock.BumpAsync(_dbContext, ct);
            if (transaction is not null) await transaction.CommitAsync(ct);
        }
        catch (Exception ex) when (IsTomorrowConcurrencyConflict(ex))
        {
            if (transaction is not null) await transaction.RollbackAsync(CancellationToken.None);
            _dbContext.ChangeTracker.Clear();
            throw new TomorrowMoveConflictException("Your plan changed during this move. Refresh it before trying again.");
        }
        // Follow-ups cannot undo a committed movement. Dispose the transaction before starting them.
        if (transaction is not null) await transaction.DisposeAsync();
        var complete = true;
        foreach (var monday in affected)
        {
            var offset = GetWeekOffset(monday, context);
            complete &= await RefreshCommittedWeekAsync(monday, context, excludeConnectionId);
            try { await _publisher.PublishFillTheGapInvalidatedAsync(offset, monday, excludeConnectionId); }
            catch (Exception ex) { complete = false; _logger.LogWarning(ex, "Tomorrow committed; suggestion publication failed for {Week}", monday); }
        }
        return new MoveScheduleResultDto("Recipe moved", true, sourceDate, destination, affected.ToArray(), complete);
    }

    private static bool IsTomorrowConcurrencyConflict(Exception ex) =>
        ex is PostgresException { SqlState: PostgresErrorCodes.SerializationFailure or PostgresErrorCodes.UniqueViolation or PostgresErrorCodes.DeadlockDetected }
        || (ex.InnerException is not null && IsTomorrowConcurrencyConflict(ex.InnerException));
}

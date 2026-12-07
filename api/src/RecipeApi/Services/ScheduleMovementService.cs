using Microsoft.EntityFrameworkCore;
using Npgsql;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Infrastructure;
using RecipeApi.Models;

namespace RecipeApi.Services;

/// <summary>
/// Handles calendar meal movement operations: swap, tomorrow cascade, and multi-week defer.
/// </summary>
public sealed class ScheduleMovementService(
    RecipeDbContext dbContext,
    ILogger<ScheduleMovementService> logger,
    IScheduleEventPublisher publisher,
    GroceryRecomputeService groceryRecomputeService,
    IClock clock,
    DeploymentCalendar calendar,
    SupperProjectionInvalidation projectionInvalidation,
    ScheduleReadService scheduleRead)
{
    public async Task<MoveScheduleResultDto?> MoveScheduleEventAsync(
        MoveScheduleDto dto,
        string? excludeConnectionId = null,
        DateOnly? referenceWeekStartDate = null,
        CancellationToken ct = default)
    {
        var context = calendar.Capture(clock.UtcNow, referenceWeekStartDate);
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

        await using var transaction = await SupperServingsService.BeginAsync(dbContext, ct);
        var monday = context.WeekStart(dto.WeekOffset);
        var toDate = monday.AddDays(dto.ToIndex.Value);

        var fromDate = dto.FromIndex is { } fromIndex ? monday.AddDays(fromIndex) : (DateOnly?)null;
        if (fromDate is { } explicitSwapFrom && await ScheduleService.HasActiveHostingOnDateAsync(dbContext, explicitSwapFrom, ct))
            throw new TomorrowMoveConflictException("Hosting occasions can only move via Find a new date.");
        if (await ScheduleService.HasActiveHostingOnDateAsync(dbContext, toDate, ct))
            throw new TomorrowMoveConflictException("Hosting occasions can only move via Find a new date.");

        // Prefer the explicit source slot when the client knows it. This avoids moving the wrong
        // event when the same recipe appears multiple times in a week.
        var fromEvent = fromDate is { } explicitFromDate
            ? await dbContext.CalendarEvents
                .Include(e => e.Dishes)
                .FirstOrDefaultAsync(e => e.Date == explicitFromDate, ct)
            : null;

        // Fallback to recipeId for older clients that do not send fromIndex.
        fromEvent ??= await dbContext.CalendarEvents
            .Include(e => e.Dishes)
            .FirstOrDefaultAsync(
                e => e.Dishes.Any(d => d.RecipeId == dto.RecipeId && d.Position == 0),
                ct);
        if (fromEvent == null)
        {
            logger.LogWarning("Move ignored: Recipe {RecipeId} not found in schedule.", dto.RecipeId);
            return null;
        }

        var headlineRecipeId = SupperDishes.Order(fromEvent.Dishes).FirstOrDefault()?.RecipeId;
        if (headlineRecipeId != dto.RecipeId)
        {
            logger.LogWarning(
                "Move ignored: source slot {FromDate} does not contain recipe {RecipeId}.",
                fromEvent.Date,
                dto.RecipeId);
            return null;
        }

        await SwapInternalAsync(fromEvent.Date, toDate, ct);

        var affected = dbContext.ChangeTracker.Entries<CalendarEvent>()
            .Where(x => x.State != EntityState.Unchanged)
            .SelectMany(x => new[] { ScheduleService.GetMonday(x.Entity.Date), ScheduleService.GetMonday(x.OriginalValues.GetValue<DateOnly>(nameof(CalendarEvent.Date))) })
            .Append(monday).Distinct().ToArray();
        await dbContext.SaveChangesAsync(ct);
        await EnlistSupperWeeksAsync(affected, ct);
        await ScheduleRevisionClock.BumpAsync(dbContext, ct);
        if (transaction is not null) { await transaction.CommitAsync(ct); await transaction.DisposeAsync(); }
        foreach (var week in affected)
        {
            await RefreshCommittedWeekAsync(week, context, excludeConnectionId);
        }
        return null;
    }

    private async Task<MoveScheduleResultDto> MoveTomorrowAsync(
        MoveScheduleDto dto, DeploymentCalendarContext context, string? excludeConnectionId, CancellationToken ct)
    {
        if (dto.FromIndex is not (>= 0 and <= 6) || dto.ToIndex is not (>= 0 and <= 6))
            throw new ArgumentException("Tomorrow requires an exact supper source.");
        var sourceNonCooking = dto.SourceNonCooking is not null
            ? ScheduleService.NormalizeNonCookingPlan(dto.SourceNonCooking, allowMystery: false)
            : dto.SourceDisposition == "order_in"
                ? new NonCookingPlanDto("order_in")
                : null;
        var sourceDate = context.WeekStart(dto.WeekOffset).AddDays(dto.FromIndex.Value);
        var destination = sourceDate.AddDays(1);
        if (context.WeekStart(dto.TargetWeekOffset ?? dto.WeekOffset).AddDays(dto.ToIndex.Value) != destination)
            throw new ArgumentException("Tomorrow must target the next calendar day.");
        var affected = new SortedSet<DateOnly> { ScheduleService.GetMonday(sourceDate) };
        DateOnly sourceLandingDate;
        await using var transaction = await SupperServingsService.BeginAsync(dbContext, ct);
        try
        {
            var source = await dbContext.CalendarEvents
                .Include(e => e.Dishes)
                .ThenInclude(d => d.Recipe)
                .SingleOrDefaultAsync(e => e.Date == sourceDate && e.MealSlot == 0, ct);
            if (await ScheduleService.HasActiveHostingOnDateAsync(dbContext, sourceDate, ct)
                || (source is not null && await ScheduleService.IsActiveHostingEntryAsync(dbContext, source.Id, ct)))
                throw new TomorrowMoveConflictException("Hosting occasions can only move via Find a new date.");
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
            DateOnly? resolvedSourceLanding = null;
            var moves = new List<(CalendarEvent Entry, DateOnly LandingDate)>();
            CalendarEvent? pendingEntry = null;
            var cursor = destination;
            while (true)
            {
                var entry = await dbContext.CalendarEvents
                    .Include(e => e.Dishes)
                    .SingleOrDefaultAsync(e => e.Date == cursor && e.MealSlot == 0, ct);
                var isHosting = await ScheduleService.HasActiveHostingOnDateAsync(dbContext, cursor, ct)
                    || (entry is not null && await ScheduleService.IsActiveHostingEntryAsync(dbContext, entry.Id, ct));
                var isNonCooking = entry is not null
                    && entry.Dishes.Count == 0
                    && (entry.NonCookingKind is not null || entry.Status == CalendarEventStatus.Skipped);

                if (isHosting || isNonCooking)
                {
                    cursor = cursor.AddDays(1);
                    continue;
                }

                if (pendingEntry is null)
                    resolvedSourceLanding = cursor;
                else
                    moves.Add((pendingEntry, cursor));

                if (entry is null)
                    break;

                CheckMovable(entry);
                pendingEntry = entry;
                cursor = cursor.AddDays(1);
            }
            sourceLandingDate = resolvedSourceLanding!.Value;
            var finalLandingDate = moves.Count > 0 ? moves[^1].LandingDate : sourceLandingDate;
            // Validate the final week range before any write, including DateOnly's upper boundary.
            context.WeekStart(GetWeekOffset(ScheduleService.GetMonday(finalLandingDate), context)).AddDays(6);
            affected.Add(ScheduleService.GetMonday(sourceLandingDate));
            foreach (var (entry, landingDate) in moves)
            {
                affected.Add(ScheduleService.GetMonday(entry.Date));
                affected.Add(ScheduleService.GetMonday(landingDate));
            }
            foreach (var monday in affected) await ScheduleService.EnsureWeekPlanExistsAsync(dbContext, clock, logger, monday);
            // Flush from the empty end so PostgreSQL's immediate date/slot uniqueness remains true.
            for (var i = moves.Count - 1; i >= 0; i--)
            {
                ct.ThrowIfCancellationRequested();
                moves[i].Entry.Date = moves[i].LandingDate;
                await dbContext.SaveChangesAsync(ct);
            }
            if (sourceNonCooking is not null || source.Status == CalendarEventStatus.Skipped)
            {
                var destinationEvent = new CalendarEvent
                {
                    Id = Guid.NewGuid(),
                    Date = sourceLandingDate,
                    Status = CalendarEventStatus.Planned,
                    MealSlot = source.MealSlot,
                    VoteCount = source.VoteCount,
                };
                dbContext.CalendarEvents.Add(destinationEvent);
                SupperDishes.MoveDishesToNewEntry(dbContext, source, destinationEvent, preservePrepared: true);
                SupperDishes.ClearDishes(dbContext, source);
                source.VoteCount = 0;
                source.Status = CalendarEventStatus.Skipped;
                if (sourceNonCooking is not null)
                { source.NonCookingKind = sourceNonCooking.Kind; source.NonCookingLabel = sourceNonCooking.CustomLabel; }
            }
            else source.Date = sourceLandingDate;
            await dbContext.SaveChangesAsync(ct);
            await EnlistSupperWeeksAsync(affected, ct);
            await ScheduleRevisionClock.BumpAsync(dbContext, ct);
            if (transaction is not null) await transaction.CommitAsync(ct);
        }
        catch (Exception ex) when (IsTomorrowConcurrencyConflict(ex))
        {
            if (transaction is not null) await transaction.RollbackAsync(CancellationToken.None);
            dbContext.ChangeTracker.Clear();
            throw new TomorrowMoveConflictException("Your plan changed during this move. Refresh it before trying again.");
        }
        // Follow-ups cannot undo a committed movement. Dispose the transaction before starting them.
        if (transaction is not null) await transaction.DisposeAsync();
        var complete = true;
        foreach (var monday in affected)
        {
            var offset = GetWeekOffset(monday, context);
            complete &= await RefreshCommittedWeekAsync(monday, context, excludeConnectionId);
            try { await publisher.PublishFillTheGapInvalidatedAsync(offset, monday, excludeConnectionId); }
            catch (Exception ex) { complete = false; logger.LogWarning(ex, "Tomorrow committed; suggestion publication failed for {Week}", monday); }
        }
        return new MoveScheduleResultDto("Recipe moved", true, sourceDate, sourceLandingDate, affected.ToArray(), complete);
    }

    private async Task<MoveScheduleResultDto> MoveDeferAsync(
        MoveScheduleDto dto,
        DeploymentCalendarContext context,
        string? excludeConnectionId,
        CancellationToken ct)
    {
        if (dto.CookedDisposition is not (null or "reset" or "preserve"))
            throw new ArgumentException("cookedDisposition must be 'reset' or 'preserve'.");

        var sourceNonCooking = dto.SourceNonCooking is not null
            ? ScheduleService.NormalizeNonCookingPlan(dto.SourceNonCooking, allowMystery: false)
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

        await using (var transaction = await SupperServingsService.BeginAsync(dbContext, ct))
        {
            var source = await dbContext.CalendarEvents
                .Include(e => e.Dishes)
                .ThenInclude(d => d.Recipe)
                .SingleOrDefaultAsync(e => e.Date == sourceDate && e.MealSlot == 0, ct);
            if (await ScheduleService.HasActiveHostingOnDateAsync(dbContext, sourceDate, ct)
                || (source is not null && await ScheduleService.IsActiveHostingEntryAsync(dbContext, source.Id, ct)))
                throw new DeferScheduleConflictException("Hosting occasions can only move via Find a new date.");
            var sourceHeadline = source is null ? null : SupperDishes.Order(source.Dishes).FirstOrDefault();
            var sourceHeadlineId = sourceHeadline?.RecipeId;
            if (source is null || sourceHeadlineId != dto.RecipeId)
                throw new KeyNotFoundException("The scheduled recipe was not found on the requested source date.");

            if (source.Status == CalendarEventStatus.AwaitingConsensus)
                throw new DeferScheduleConflictException("Meals awaiting consensus cannot be deferred.");

            var orderedDishes = SupperDishes.Order(source.Dishes);

            sourceMonday = ScheduleService.GetMonday(source.Date);
            destinationDate = await FindFirstAvailableDateAsync(nextWeekStart, ct);
            destinationMonday = ScheduleService.GetMonday(destinationDate);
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

            if (!await dbContext.WeeklyPlans.AnyAsync(p => p.WeekStartDate == destinationMonday, ct))
            {
                dbContext.WeeklyPlans.Add(new WeeklyPlan
                {
                    CreatedAt = clock.UtcNow,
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
                if (preserveCooked) ScheduleService.CopyPreparation(source, destinationEvent);

                dbContext.CalendarEvents.Add(destinationEvent);
                SupperDishes.MoveDishesToNewEntry(dbContext, source, destinationEvent, preservePrepared);
                source.Status = CalendarEventStatus.Skipped;
                ScheduleService.ClearPreparation(source);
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
                    ScheduleService.ClearPreparation(source);
                    foreach (var dish in source.Dishes)
                    {
                        dish.PreparedOn = null;
                        dish.PreparedAtUtc = null;
                    }
                }
            }

            await ScheduleService.SaveChangesAndRecalculateLastCookedDatesAsync(dbContext, recalcIds, ct);

            mondays = new[] { sourceMonday, destinationMonday }.Distinct().ToArray();
            await EnlistSupperWeeksAsync(mondays, ct);
            await ScheduleRevisionClock.BumpAsync(dbContext, ct);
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

    private async Task<DateOnly> FindFirstAvailableDateAsync(DateOnly startDate, CancellationToken ct)
    {
        for (var date = startDate; ; date = date.AddDays(1))
        {
            if (await ScheduleService.HasActiveHostingOnDateAsync(dbContext, date, ct)) continue;
            if (!await dbContext.CalendarEvents.AnyAsync(e => e.Date == date, ct)) return date;
        }
    }

    private async Task SwapInternalAsync(DateOnly fromDate, DateOnly toDate, CancellationToken ct = default)
    {
        var fromEvent = await dbContext.CalendarEvents
            .Include(e => e.Dishes)
            .ThenInclude(d => d.Recipe)
            .FirstOrDefaultAsync(e => e.Date == fromDate, ct);
        var toEvent = await dbContext.CalendarEvents
            .Include(e => e.Dishes)
            .ThenInclude(d => d.Recipe)
            .FirstOrDefaultAsync(e => e.Date == toDate, ct);

        if (fromEvent != null && (await ScheduleService.IsActiveHostingEntryAsync(dbContext, fromEvent.Id, ct) || await ScheduleService.HasActiveHostingOnDateAsync(dbContext, fromDate, ct)))
            throw new TomorrowMoveConflictException("Hosting occasions can only move via Find a new date.");
        if (toEvent != null && (await ScheduleService.IsActiveHostingEntryAsync(dbContext, toEvent.Id, ct) || await ScheduleService.HasActiveHostingOnDateAsync(dbContext, toDate, ct)))
            throw new TomorrowMoveConflictException("Hosting occasions can only move via Find a new date.");

        if (fromEvent != null && toEvent != null)
        {
            logger.LogInformation("Swapping recipes between {From} and {To}", fromDate, toDate);
            await SupperDishes.SwapDishesAsync(dbContext, fromEvent, toEvent, ct);
            ScheduleService.SwapPreparation(fromEvent, toEvent);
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

    private static bool IsTomorrowConcurrencyConflict(Exception ex) =>
        ex is PostgresException { SqlState: PostgresErrorCodes.SerializationFailure or PostgresErrorCodes.UniqueViolation or PostgresErrorCodes.DeadlockDetected }
        || (ex.InnerException is not null && IsTomorrowConcurrencyConflict(ex.InnerException));
}

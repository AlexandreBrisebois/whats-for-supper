using System.Data;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Infrastructure;
using RecipeApi.Models;

namespace RecipeApi.Services;

public partial class ScheduleService(RecipeDbContext dbContext, ILogger<ScheduleService> logger, IScheduleEventPublisher publisher, GroceryRecomputeService groceryRecomputeService, IClock clock, DeploymentCalendar calendar, HistoricalInterestService historicalInterest, GroceryCheckCoordinator groceryChecks, SupperProjectionInvalidation projectionInvalidation, GroceryExtraService? groceryExtras = null, GroceryExtraRolloverService? groceryExtraRollover = null, GroceryPresentationService? groceryPresentation = null, FoodVocabularyStore? groceryVocabulary = null, RecoveryBoundary? groceryRecoveryBoundary = null)
{
    private readonly RecipeDbContext _dbContext = dbContext;
    private readonly ILogger<ScheduleService> _logger = logger;
    private readonly IScheduleEventPublisher _publisher = publisher;
    private readonly GroceryRecomputeService _groceryRecomputeService = groceryRecomputeService;
    private readonly IClock _clock = clock;
    private readonly DeploymentCalendar _calendar = calendar;
    private readonly HistoricalInterestService _historicalInterest = historicalInterest;
    private readonly GroceryExtraService? _groceryExtras = groceryExtras;
    private readonly GroceryExtraRolloverService? _groceryExtraRollover = groceryExtraRollover;

    public Task<ScheduleDays> GetScheduleAsync(int weekOffset, DateOnly? referenceWeekStartDate = null) =>
        ReadScheduleAsync(weekOffset, _calendar.Capture(_clock.UtcNow, referenceWeekStartDate));

    private async Task<ScheduleDays> ReadScheduleAsync(int weekOffset, DeploymentCalendarContext context)
    {
        var monday = context.WeekStart(weekOffset);
        var sunday = monday.AddDays(6);

        if (monday == context.CurrentWeekStartDate && _groceryExtraRollover is not null)
            await _groceryExtraRollover.ReconcileAsync(context.CurrentWeekStartDate);

        // Rollover commits first. The returned calendar, check map and derived freshness
        // then come from one snapshot, independent of entities tracked by a prior write.
        await using var transaction = _dbContext.Database.IsRelational() && _dbContext.Database.CurrentTransaction is null
            ? await _dbContext.Database.BeginTransactionAsync(IsolationLevel.RepeatableRead) : null;
        var events = await _dbContext.CalendarEvents.AsNoTracking()
            .Include(e => e.Dishes)
            .ThenInclude(d => d.Recipe)
            .Where(e => e.Date >= monday && e.Date <= sunday)
            .ToListAsync();

        var plan = await _dbContext.WeeklyPlans.AsNoTracking().FirstOrDefaultAsync(p => p.WeekStartDate == monday);
        var isLocked = plan?.Status == WeeklyPlanStatus.Locked;
        var status = (int)(plan?.Status ?? WeeklyPlanStatus.Draft);

        var entryIds = events.Where(e => e.MealSlot == 0).Select(e => e.Id).ToArray();
        var hostingOccasions = entryIds.Length == 0
            ? new Dictionary<Guid, HostingOccasion>()
            : await _dbContext.HostingOccasions.AsNoTracking()
                .Where(h => h.ScheduleEntryId != null && entryIds.Contains(h.ScheduleEntryId.Value) && h.Status != "cancelled")
                .ToDictionaryAsync(h => h.ScheduleEntryId!.Value);
        var liveMembers = hostingOccasions.Count == 0
            ? new Dictionary<Guid, FamilyMember>()
            : await _dbContext.FamilyMembers.AsNoTracking().ToDictionaryAsync(m => m.Id);
        var hostingRecipeIds = hostingOccasions.Count == 0
            ? new HashSet<Guid>()
            : await _dbContext.Recipes.AsNoTracking().Select(r => r.Id).ToHashSetAsync();

        var days = new List<ScheduleDayDto>();
        for (int i = 0; i < 7; i++)
        {
            var date = monday.AddDays(i);
            var @event = events.FirstOrDefault(e => e.Date == date && e.MealSlot == 0);
            var occasion = @event is not null ? hostingOccasions.GetValueOrDefault(@event.Id) : null;
            days.Add(BuildScheduleDayDto(date, @event, occasion, liveMembers, hostingRecipeIds));
        }

        var groceryState = plan?.GroceryState != null
            ? JsonSerializer.Deserialize<Dictionary<string, bool>>(plan.GroceryState)
            : new Dictionary<string, bool>();

        var groceryItems = plan?.GroceryItems != null
            ? JsonSerializer.Deserialize<List<GroceryLineItemDto>>(plan.GroceryItems)
            : new List<GroceryLineItemDto>();
        if (plan is not null) GroceryRowState.RequireCurrent(plan, groceryItems ?? []);

        var round = await _dbContext.VotingRoundStates.AsNoTracking().SingleOrDefaultAsync();
        var roundId = plan?.VotingRoundId ?? plan?.LastClosedRoundId ??
            (round?.WeekStartDate is null || round.WeekStartDate == monday ? round?.RoundId : null);
        var extras = _groceryExtras is null ? [] : await _groceryExtras.ReadForViewAsync(monday, context.CurrentWeekStartDate);
        var revision = await ScheduleRevisionClock.ReadAsync(_dbContext);
        if (transaction is not null) await transaction.CommitAsync();
        var presentation = groceryPresentation is null ? null : await groceryPresentation.DecorateAsync(
            new(_clock.UtcNow, monday, plan?.GroceryListVersion ?? "1", groceryState ?? [], groceryItems ?? []));
        return new ScheduleDays(weekOffset, isLocked, status, days, context, monday, groceryState, presentation?.Rows ?? groceryItems,
            roundId, extras, SupperServingsService.Freshness(plan, "legacy"), plan?.GroceryListVersion)
        {
            PresentationVersion = presentation?.PresentationVersion ?? "0",
            PresentationEpoch = presentation?.PresentationEpoch ?? Guid.Empty,
            Revision = revision,
        };
    }

    public async Task OpenVotingAsync(int weekOffset, string? excludeConnectionId = null, DateOnly? referenceWeekStartDate = null)
    {
        var context = _calendar.Capture(_clock.UtcNow, referenceWeekStartDate);
        var monday = context.WeekStart(weekOffset);
        var currentMonday = context.CurrentWeekStartDate;
        List<DateOnly> closedMondays = [];
        await using (var transaction = await VotingBoundary.BeginAsync(_dbContext))
        {
            var state = await VotingBoundary.StateAsync(_dbContext);
            var legacyOpen = await _dbContext.WeeklyPlans.Where(p => p.Status == WeeklyPlanStatus.VotingOpen).ToListAsync();
            if (state.WeekStartDate is null && legacyOpen.Count > 1 && legacyOpen.All(p => p.VotingRoundId is null) &&
                legacyOpen.Any(p => p.WeekStartDate == monday))
            {
                // An explicit open chooses the owner of an ambiguous pre-upgrade round.
                // Keep every vote and calendar entry; do not invent a historical close.
                foreach (var legacy in legacyOpen)
                {
                    legacy.Status = legacy.WeekStartDate == monday ? WeeklyPlanStatus.VotingOpen : WeeklyPlanStatus.Draft;
                    legacy.RequiresRoundIdentity = true;
                }
                await _dbContext.SaveChangesAsync();
            }
            var expiredPlans = await _dbContext.WeeklyPlans
                .Where(p => p.Status == WeeklyPlanStatus.VotingOpen && p.WeekStartDate < currentMonday && p.WeekStartDate != monday)
                .OrderBy(p => p.WeekStartDate)
                .ToListAsync();
            if (expiredPlans.Count > 0 || (state.WeekStartDate is { } expiredOwner && expiredOwner < currentMonday && expiredOwner != monday))
            {
                (closedMondays, _) = await CloseExpiredPlansInTransactionAsync(
                    expiredPlans,
                    state,
                    currentMonday,
                    excludeMonday: monday);
            }
            if ((state.WeekStartDate is { } owner && owner != monday) ||
                await _dbContext.WeeklyPlans.AnyAsync(p => p.Status == WeeklyPlanStatus.VotingOpen && p.WeekStartDate != monday))
                throw new VotingConflictException("Another week owns voting. Refresh the planner.");
            var plan = await _dbContext.WeeklyPlans.FirstOrDefaultAsync(p => p.WeekStartDate == monday);
            if (plan is null)
            {
                plan = new WeeklyPlan { WeekStartDate = monday, CreatedAt = _clock.UtcNow };
                _dbContext.WeeklyPlans.Add(plan);
            }
            if (plan.Status != WeeklyPlanStatus.VotingOpen || plan.VotingRoundId is null)
            {
                plan.RequiresRoundIdentity |= plan.Status == WeeklyPlanStatus.Locked || plan.LastClosedRoundId is not null;
                plan.VotingRoundId = state.RoundId;
            }
            plan.Status = WeeklyPlanStatus.VotingOpen;
            state.WeekStartDate = monday;
            state.HistoryGeneration = Guid.NewGuid();
            await _dbContext.SaveChangesAsync();
            await ScheduleRevisionClock.BumpAsync(_dbContext);
            if (transaction is not null) await transaction.CommitAsync();
        }
        foreach (var closedMonday in closedMondays)
        {
            var closedOffset = GetWeekOffset(closedMonday, context);
            await _publisher.PublishWeekUpdatedAsync(await ReadScheduleAsync(closedOffset, context), excludeConnectionId);
            await _publisher.PublishFillTheGapInvalidatedAsync(closedOffset, closedMonday, excludeConnectionId);
        }
        await _publisher.PublishWeekUpdatedAsync(await ReadScheduleAsync(weekOffset, context), excludeConnectionId);
        await _publisher.PublishAllSuggestionsInvalidatedAsync();
    }

    public async Task LockScheduleAsync(int weekOffset, string? excludeConnectionId = null,
        DateOnly? referenceWeekStartDate = null, Guid? votingRoundId = null)
    {
        var context = _calendar.Capture(_clock.UtcNow, referenceWeekStartDate);
        var monday = context.WeekStart(weekOffset);
        await using (var transaction = await VotingBoundary.BeginAsync(_dbContext))
        {
            var state = await VotingBoundary.StateAsync(_dbContext);
            var plan = await _dbContext.WeeklyPlans.FirstOrDefaultAsync(p => p.WeekStartDate == monday);
            // A receipt is checked before current-round ownership: replay never mutates a newer round.
            var replay = plan?.LastClosedRoundId is { } receipt &&
                (votingRoundId == receipt || (votingRoundId is null && plan.Status == WeeklyPlanStatus.Locked));
            if (!replay)
            {
                if ((state.WeekStartDate is { } owner && owner != monday) ||
                    await _dbContext.WeeklyPlans.AnyAsync(p => p.Status == WeeklyPlanStatus.VotingOpen && p.WeekStartDate != monday) ||
                    (votingRoundId is { } requested && requested != state.RoundId) ||
                    (votingRoundId is null && (plan?.RequiresRoundIdentity == true || state.RequiresRoundIdentity)))
                    throw new VotingConflictException("Voting changed. Refresh the planner before closing this round.");
                if (plan is null)
                {
                    plan = new WeeklyPlan { WeekStartDate = monday, CreatedAt = _clock.UtcNow };
                    _dbContext.WeeklyPlans.Add(plan);
                }
                await CloseRoundInTransactionAsync(plan, state, monday);
            }
            if (transaction is not null) await transaction.CommitAsync();
        }
        await _publisher.PublishWeekUpdatedAsync(await ReadScheduleAsync(weekOffset, context), excludeConnectionId);
        await _publisher.PublishFillTheGapInvalidatedAsync(weekOffset, monday, excludeConnectionId);
        await _publisher.PublishAllSuggestionsInvalidatedAsync();
    }

    private async Task CloseRoundInTransactionAsync(WeeklyPlan plan, VotingRoundState state, DateOnly monday, CancellationToken ct = default)
    {
        var sunday = monday.AddDays(6);
        var events = await _dbContext.CalendarEvents
            .Include(e => e.Dishes)
            .Where(e => e.Date >= monday && e.Date <= sunday)
            .ToListAsync(ct);
        var votes = await _dbContext.RecipeVotes.ToListAsync(ct);
        var selected = events.Where(e =>
            e.Status is CalendarEventStatus.Planned or CalendarEventStatus.Locked or CalendarEventStatus.Cooked)
            .SelectMany(e => e.Dishes)
            .Select(d => d.RecipeId).ToHashSet();
        var history = await _dbContext.WeeklyHouseholdInterests.Where(x => x.WeekStartDate == monday).ToDictionaryAsync(x => x.RecipeId, ct);
        foreach (var group in votes.GroupBy(v => v.RecipeId))
        {
            var likes = group.Count(v => v.Vote == VoteType.Like);
            history.TryGetValue(group.Key, out var row);
            if (likes == 0)
            {
                if (row is not null) _dbContext.WeeklyHouseholdInterests.Remove(row);
                continue;
            }
            if (row is null)
            {
                row = new WeeklyHouseholdInterest { WeekStartDate = monday, RecipeId = group.Key };
                _dbContext.WeeklyHouseholdInterests.Add(row);
            }
            row.PositiveCount = likes;
            row.Selected = selected.Contains(group.Key);
            row.CapturedAt = _clock.UtcNow;
            row.CloseId = state.RoundId;
        }
        var counts = votes.Where(v => v.Vote == VoteType.Like).GroupBy(v => v.RecipeId).ToDictionary(g => g.Key, g => g.Count());
        // Retire the materialized live contribution with the round. Preserve cooked
        // affinity; legacy facts lack a decomposition, so rebuild that component.
        var facts = await _dbContext.RecipeSearchAffinityFacts.ToListAsync(ct);
        var cookedCounts = await _dbContext.SupperDishes
            .Where(d => d.Occurrence != null && (d.Occurrence.Status == CalendarEventStatus.Cooked || d.PreparedOn != null))
            .GroupBy(d => d.RecipeId).Select(g => new { Id = g.Key, Count = g.Count() }).ToDictionaryAsync(x => x.Id, x => x.Count, ct);
        foreach (var fact in facts)
        {
            fact.Affinity = fact.LiveVoteContribution is { } live ? fact.Affinity - live : cookedCounts.GetValueOrDefault(fact.RecipeId);
            fact.LiveVoteContribution = 0;
        }
        var eventIds = events.Select(e => e.Id).ToArray();
        var hostingEntryIds = eventIds.Length == 0
            ? new HashSet<Guid>()
            : await _dbContext.HostingOccasions.AsNoTracking()
                .Where(h => h.ScheduleEntryId != null && eventIds.Contains(h.ScheduleEntryId.Value) && h.Status != "cancelled")
                .Select(h => h.ScheduleEntryId!.Value)
                .ToHashSetAsync(ct);

        foreach (var entry in events)
        {
            if (hostingEntryIds.Contains(entry.Id))
                continue;
            if (entry.Status is not (CalendarEventStatus.Cooked or CalendarEventStatus.Skipped))
                entry.Status = CalendarEventStatus.Locked;
            var headline = entry.Dishes.OrderBy(d => d.Position).ThenBy(d => d.RecipeId).FirstOrDefault();
            if (headline is not null && counts.TryGetValue(headline.RecipeId, out var count)) entry.VoteCount = count;
        }
        plan.Status = WeeklyPlanStatus.Locked;
        plan.LastClosedRoundId = state.RoundId;
        plan.VotingRoundId = null;
        state.RoundId = Guid.NewGuid();
        state.WeekStartDate = null;
        state.HistoryGeneration = Guid.NewGuid();
        _dbContext.RecipeVotes.RemoveRange(votes);
        await _dbContext.SaveChangesAsync(ct);
        await ScheduleRevisionClock.BumpAsync(_dbContext, ct);
    }

    private async Task<(List<DateOnly> ClosedMondays, bool Changed)> CloseExpiredPlansInTransactionAsync(
        List<WeeklyPlan> expiredPlans,
        VotingRoundState state,
        DateOnly currentMonday,
        DateOnly? excludeMonday = null,
        CancellationToken ct = default)
    {
        List<DateOnly> closedMondays = [];
        var changed = false;
        if (expiredPlans.Count > 0)
        {
            var owningExpired = expiredPlans.FirstOrDefault(p => p.WeekStartDate == state.WeekStartDate)
                ?? (state.WeekStartDate is null ? expiredPlans[0] : null);
            if (owningExpired is not null)
            {
                await CloseRoundInTransactionAsync(owningExpired, state, owningExpired.WeekStartDate, ct);
                closedMondays.Add(owningExpired.WeekStartDate);
                changed = true;
            }
            var extraUpdated = false;
            foreach (var extra in expiredPlans)
            {
                if (extra == owningExpired) continue;
                extra.Status = WeeklyPlanStatus.Locked;
                extra.VotingRoundId = null;
                closedMondays.Add(extra.WeekStartDate);
                extraUpdated = true;
                changed = true;
            }
            if (extraUpdated)
            {
                await _dbContext.SaveChangesAsync(ct);
                await ScheduleRevisionClock.BumpAsync(_dbContext, ct);
            }
        }
        if (state.WeekStartDate is { } staleOwner && staleOwner < currentMonday && staleOwner != excludeMonday)
        {
            state.WeekStartDate = null;
            state.RoundId = Guid.NewGuid();
            state.HistoryGeneration = Guid.NewGuid();
            await _dbContext.SaveChangesAsync(ct);
            await ScheduleRevisionClock.BumpAsync(_dbContext, ct);
            changed = true;
        }
        return (closedMondays, changed);
    }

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

    public async Task CloseExpiredVotingRoundsAsync(CancellationToken ct = default)
    {
        var context = _calendar.Capture(_clock.UtcNow);
        var currentMonday = context.CurrentWeekStartDate;
        List<DateOnly> closedMondays;
        bool changed;
        await using (var transaction = await VotingBoundary.BeginAsync(_dbContext, ct))
        {
            var expiredPlans = await _dbContext.WeeklyPlans
                .Where(p => p.Status == WeeklyPlanStatus.VotingOpen && p.WeekStartDate < currentMonday)
                .OrderBy(p => p.WeekStartDate)
                .ToListAsync(ct);
            var existingState = await _dbContext.VotingRoundStates.AsNoTracking().SingleOrDefaultAsync(ct);
            if (expiredPlans.Count == 0 && (existingState?.WeekStartDate is not { } owner || owner >= currentMonday))
                return;

            var state = await VotingBoundary.StateAsync(_dbContext, ct);
            (closedMondays, changed) = await CloseExpiredPlansInTransactionAsync(
                expiredPlans,
                state,
                currentMonday,
                ct: ct);
            if (transaction is not null) await transaction.CommitAsync(ct);
        }

        if (!changed) return;
        foreach (var closedMonday in closedMondays)
        {
            var offset = GetWeekOffset(closedMonday, context);
            await _publisher.PublishWeekUpdatedAsync(await ReadScheduleAsync(offset, context));
            await _publisher.PublishFillTheGapInvalidatedAsync(offset, closedMonday);
        }
        await _publisher.PublishAllSuggestionsInvalidatedAsync();
    }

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

    private async Task<DateOnly> FindFirstAvailableDateAsync(DateOnly startDate, CancellationToken ct)
    {
        for (var date = startDate; ; date = date.AddDays(1))
        {
            if (await HasActiveHostingOnDateAsync(date, ct)) continue;
            if (!await _dbContext.CalendarEvents.AnyAsync(e => e.Date == date, ct)) return date;
        }
    }

    private async Task RecalculateLastCookedDateAsync(Guid recipeId, CancellationToken ct, DateTimeOffset? observedLegacyCookingAt = null)
    {
        var recipe = await _dbContext.Recipes.FindAsync([recipeId], ct);
        if (recipe is null) return;
        var latest = await _dbContext.SupperDishes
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

    private async Task SaveChangesAndRecalculateLastCookedDatesAsync(IEnumerable<Guid> recipeIds, CancellationToken ct)
    {
        await using var transaction = _dbContext.Database.IsRelational() && _dbContext.Database.CurrentTransaction is null
            ? await _dbContext.Database.BeginTransactionAsync(ct) : null;
        await _dbContext.SaveChangesAsync(ct);

        foreach (var recipeId in recipeIds.Distinct())
            await RecalculateLastCookedDateAsync(recipeId, ct);

        await _dbContext.SaveChangesAsync(ct);
        if (transaction is not null)
        {
            await ScheduleRevisionClock.BumpAsync(_dbContext, ct);
            await transaction.CommitAsync(ct);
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

    public async Task RemoveRecipeAsync(DateOnly date, string? excludeConnectionId = null, string? expectedPlanToken = null)
    {
        var context = _calendar.Capture(_clock.UtcNow);
        await using var transaction = await SupperServingsService.BeginAsync(_dbContext, CancellationToken.None);
        var @event = expectedPlanToken is null
            ? await _dbContext.CalendarEvents
                .Include(e => e.Dishes)
                .FirstOrDefaultAsync(e => e.Date == date)
            : await RemoveExpectedSupperAsync(date, expectedPlanToken);
        if (@event != null)
        {
            if (expectedPlanToken is null && await IsActiveHostingEntryAsync(@event.Id))
                throw new RemovalConflictException("Hosting occasions cannot be removed from the planner directly; cancel the hosting occasion instead.");

            // Derive the Monday of the week containing the removed event's date
            var monday = GetMonday(date);
            var weekOffset = GetWeekOffset(monday, context);

            if (expectedPlanToken is null)
            {
                var recalcIds = @event.Dishes
                    .Where(d => @event.Status == CalendarEventStatus.Cooked || d.PreparedAtUtc is not null)
                    .Select(d => d.RecipeId)
                    .ToHashSet();
                if (@event.Dishes.Count > 0)
                    _dbContext.SupperDishes.RemoveRange(@event.Dishes.ToArray());
                _dbContext.CalendarEvents.Remove(@event);
                if (recalcIds.Count > 0)
                    await SaveChangesAndRecalculateLastCookedDatesAsync(recalcIds, CancellationToken.None);
                else
                    await _dbContext.SaveChangesAsync();
            }
            await EnlistSupperWeeksAsync([monday], CancellationToken.None);
            await ScheduleRevisionClock.BumpAsync(_dbContext);
            if (transaction is not null) { await transaction.CommitAsync(); await transaction.DisposeAsync(); }
            _logger.LogInformation("Removed recipe from date {Date}", date);

            await RefreshCommittedWeekAsync(monday, context, excludeConnectionId);
            try { await _publisher.PublishFillTheGapInvalidatedAsync(weekOffset, monday, excludeConnectionId); }
            catch (Exception ex) { _logger.LogWarning(ex, "Removal committed; suggestion publication failed for {Week}", monday); }
        }
    }

    public Task<SmartDefaultsDto> GetSmartDefaultsAsync(int weekOffset, DateOnly? referenceWeekStartDate = null) =>
        ReadSmartDefaultsAsync(weekOffset, _calendar.Capture(_clock.UtcNow, referenceWeekStartDate));

    private Task<SmartDefaultsDto> ReadSmartDefaultsAsync(int weekOffset, DeploymentCalendarContext context) =>
        new SmartDefaultsReader(_dbContext).ReadAsync(weekOffset, context);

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

    private static NonCookingPlanDto NormalizeNonCookingPlan(NonCookingPlanDto plan, bool allowMystery)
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

    public Task<Dictionary<string, bool>> UpdateGroceryStateAsync(
        int weekOffset,
        Dictionary<string, bool> groceryState,
        string? excludeConnectionId = null,
        CancellationToken ct = default, DateOnly? referenceWeekStartDate = null) =>
        WriteGroceryStateAsync(weekOffset, _ => new Dictionary<string, bool>(groceryState), excludeConnectionId, ct, referenceWeekStartDate);

    public async Task ToggleGroceryItemAsync(
        int weekOffset,
        string ingredientName,
        bool checked_,
        string? excludeConnectionId = null,
        CancellationToken ct = default, DateOnly? referenceWeekStartDate = null)
    {
        await WriteGroceryStateAsync(weekOffset, current =>
        {
            current[ingredientName] = checked_;
            return current;
        }, excludeConnectionId, ct, referenceWeekStartDate);
    }

    private Task<Dictionary<string, bool>> WriteGroceryStateAsync(int weekOffset,
        Func<Dictionary<string, bool>, Dictionary<string, bool>> update,
        string? excludeConnectionId, CancellationToken ct, DateOnly? referenceWeekStartDate)
    {
        var monday = _calendar.Capture(_clock.UtcNow, referenceWeekStartDate).WeekStart(weekOffset);
        return groceryChecks.ProcessAsync(async db =>
        {
            await using var transaction = db.Database.IsRelational() && db.Database.CurrentTransaction is null
                ? await db.Database.BeginTransactionAsync(ct) : null;
            var plan = await db.WeeklyPlans.FirstOrDefaultAsync(p => p.WeekStartDate == monday, ct)
                ?? throw new KeyNotFoundException($"Weekly plan for week starting {monday} not found.");
            var current = JsonSerializer.Deserialize<Dictionary<string, bool>>(plan.GroceryState ?? "{}") ?? [];
            var result = update(current);
            plan.GroceryState = JsonSerializer.Serialize(result);
            await db.SaveChangesAsync(ct);
            await ScheduleRevisionClock.BumpAsync(db, ct);
            if (transaction is not null) await transaction.CommitAsync(ct);
            GroceryCheckCoordinator.SynchronizeTrackedPlan(_dbContext, monday, plan.GroceryState, plan.GroceryItems);
            await _publisher.PublishGroceryUpdatedAsync(weekOffset, result, monday, excludeConnectionId);
            return result;
        }, ct);
    }

    /// <summary>
    /// Ensures a WeeklyPlan row exists for the given Monday.
    /// Called by any operation that places a recipe onto a week — the plan must
    /// exist before grocery state can be persisted against it.
    /// </summary>
    private async Task EnsureWeekPlanExistsAsync(DateOnly monday)
    {
        var exists = await _dbContext.WeeklyPlans.AnyAsync(p => p.WeekStartDate == monday);
        if (!exists)
        {
            _dbContext.WeeklyPlans.Add(new WeeklyPlan
            {
                CreatedAt = _clock.UtcNow,
                Id = Guid.NewGuid(),
                WeekStartDate = monday,
                Status = WeeklyPlanStatus.Draft
            });
            _logger.LogInformation("Created WeeklyPlan for week starting {Date}", monday);
            await _dbContext.SaveChangesAsync();
        }
    }

    private static readonly string[] DayNames = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

    internal static ScheduleDayDto BuildScheduleDayDto(
        DateOnly date,
        CalendarEvent? @event,
        HostingOccasion? hostingOccasion = null,
        IReadOnlyDictionary<Guid, FamilyMember>? liveMembers = null,
        IReadOnlySet<Guid>? liveRecipeIds = null) =>
        new(
            DayNames[((int)date.DayOfWeek + 6) % 7],
            date.ToString("yyyy-MM-dd"),
            (int)(@event?.Status ?? CalendarEventStatus.Planned),
            @event is null ? null : PlanToken(@event),
            @event?.Id,
            Preparation(@event))
        {
            Plan = hostingOccasion is not null
                ? HostingProjection.ToPlanDto(hostingOccasion, @event, liveMembers ?? new Dictionary<Guid, FamilyMember>(), liveRecipeIds ?? new HashSet<Guid>())
                : SupperPlan.From(@event),
        };

    private Task<HostingOccasion?> GetActiveHostingOccasionAsync(Guid scheduleEntryId, CancellationToken ct = default) =>
        _dbContext.HostingOccasions.AsNoTracking()
            .SingleOrDefaultAsync(h => h.ScheduleEntryId == scheduleEntryId && h.Status != "cancelled", ct);

    private Task<bool> IsActiveHostingEntryAsync(Guid scheduleEntryId, CancellationToken ct = default) =>
        _dbContext.HostingOccasions.AsNoTracking()
            .AnyAsync(h => h.ScheduleEntryId == scheduleEntryId && h.Status != "cancelled", ct);

    private Task<bool> HasActiveHostingOnDateAsync(DateOnly date, CancellationToken ct = default) =>
        _dbContext.HostingOccasions.AsNoTracking()
            .AnyAsync(h => h.SupperDate == date && h.Status != "cancelled", ct);

    private async Task<SupperPlanDto> BuildHostingPlanAsync(HostingOccasion occasion, CalendarEvent? entry, CancellationToken ct = default)
    {
        var liveMembers = await _dbContext.FamilyMembers.AsNoTracking().ToDictionaryAsync(m => m.Id, ct);
        var liveRecipeIds = await _dbContext.Recipes.AsNoTracking().Select(r => r.Id).ToHashSetAsync(ct);
        return HostingProjection.ToPlanDto(occasion, entry, liveMembers, liveRecipeIds);
    }

    private static DateOnly GetMonday(DateOnly date) => date.AddDays(-((int)date.DayOfWeek + 6) % 7);

    private int GetWeekOffset(DateOnly monday, DeploymentCalendarContext? context = null) =>
        (monday.DayNumber - (context ?? _calendar.Capture(_clock.UtcNow)).ReferenceWeekStartDate.DayNumber) / 7;
}

using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Infrastructure;
using RecipeApi.Models;

namespace RecipeApi.Services;

/// <summary>
/// Owns voting-round lifecycle: opening voting, locking/closing a round, and expiring stale rounds.
/// </summary>
public sealed class ScheduleVotingService(
    RecipeDbContext dbContext,
    IScheduleEventPublisher publisher,
    IClock clock,
    DeploymentCalendar calendar,
    ScheduleReadService scheduleRead)
{
    public async Task OpenVotingAsync(int weekOffset, string? excludeConnectionId = null, DateOnly? referenceWeekStartDate = null)
    {
        var context = calendar.Capture(clock.UtcNow, referenceWeekStartDate);
        var monday = context.WeekStart(weekOffset);
        var currentMonday = context.CurrentWeekStartDate;
        List<DateOnly> closedMondays = [];
        await using (var transaction = await VotingBoundary.BeginAsync(dbContext))
        {
            var state = await VotingBoundary.StateAsync(dbContext);
            var legacyOpen = await dbContext.WeeklyPlans.Where(p => p.Status == WeeklyPlanStatus.VotingOpen).ToListAsync();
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
                await dbContext.SaveChangesAsync();
            }
            var expiredPlans = await dbContext.WeeklyPlans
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
                await dbContext.WeeklyPlans.AnyAsync(p => p.Status == WeeklyPlanStatus.VotingOpen && p.WeekStartDate != monday))
                throw new VotingConflictException("Another week owns voting. Refresh the planner.");
            var plan = await dbContext.WeeklyPlans.FirstOrDefaultAsync(p => p.WeekStartDate == monday);
            if (plan is null)
            {
                plan = new WeeklyPlan { WeekStartDate = monday, CreatedAt = clock.UtcNow };
                dbContext.WeeklyPlans.Add(plan);
            }
            if (plan.Status != WeeklyPlanStatus.VotingOpen || plan.VotingRoundId is null)
            {
                plan.RequiresRoundIdentity |= plan.Status == WeeklyPlanStatus.Locked || plan.LastClosedRoundId is not null;
                plan.VotingRoundId = state.RoundId;
            }
            plan.Status = WeeklyPlanStatus.VotingOpen;
            state.WeekStartDate = monday;
            state.HistoryGeneration = Guid.NewGuid();
            await dbContext.SaveChangesAsync();
            await ScheduleRevisionClock.BumpAsync(dbContext);
            if (transaction is not null) await transaction.CommitAsync();
        }
        foreach (var closedMonday in closedMondays)
        {
            var closedOffset = GetWeekOffset(closedMonday, context);
            await publisher.PublishWeekUpdatedAsync(await scheduleRead.ReadScheduleAsync(closedOffset, context), excludeConnectionId);
            await publisher.PublishFillTheGapInvalidatedAsync(closedOffset, closedMonday, excludeConnectionId);
        }
        await publisher.PublishWeekUpdatedAsync(await scheduleRead.ReadScheduleAsync(weekOffset, context), excludeConnectionId);
        await publisher.PublishAllSuggestionsInvalidatedAsync();
    }

    public async Task LockScheduleAsync(int weekOffset, string? excludeConnectionId = null,
        DateOnly? referenceWeekStartDate = null, Guid? votingRoundId = null)
    {
        var context = calendar.Capture(clock.UtcNow, referenceWeekStartDate);
        var monday = context.WeekStart(weekOffset);
        await using (var transaction = await VotingBoundary.BeginAsync(dbContext))
        {
            var state = await VotingBoundary.StateAsync(dbContext);
            var plan = await dbContext.WeeklyPlans.FirstOrDefaultAsync(p => p.WeekStartDate == monday);
            // A receipt is checked before current-round ownership: replay never mutates a newer round.
            var replay = plan?.LastClosedRoundId is { } receipt &&
                (votingRoundId == receipt || (votingRoundId is null && plan.Status == WeeklyPlanStatus.Locked));
            if (!replay)
            {
                if ((state.WeekStartDate is { } owner && owner != monday) ||
                    await dbContext.WeeklyPlans.AnyAsync(p => p.Status == WeeklyPlanStatus.VotingOpen && p.WeekStartDate != monday) ||
                    (votingRoundId is { } requested && requested != state.RoundId) ||
                    (votingRoundId is null && (plan?.RequiresRoundIdentity == true || state.RequiresRoundIdentity)))
                    throw new VotingConflictException("Voting changed. Refresh the planner before closing this round.");
                if (plan is null)
                {
                    plan = new WeeklyPlan { WeekStartDate = monday, CreatedAt = clock.UtcNow };
                    dbContext.WeeklyPlans.Add(plan);
                }
                await CloseRoundInTransactionAsync(plan, state, monday);
            }
            if (transaction is not null) await transaction.CommitAsync();
        }
        await publisher.PublishWeekUpdatedAsync(await scheduleRead.ReadScheduleAsync(weekOffset, context), excludeConnectionId);
        await publisher.PublishFillTheGapInvalidatedAsync(weekOffset, monday, excludeConnectionId);
        await publisher.PublishAllSuggestionsInvalidatedAsync();
    }

    private async Task CloseRoundInTransactionAsync(WeeklyPlan plan, VotingRoundState state, DateOnly monday, CancellationToken ct = default)
    {
        var sunday = monday.AddDays(6);
        var events = await dbContext.CalendarEvents
            .Include(e => e.Dishes)
            .Where(e => e.Date >= monday && e.Date <= sunday)
            .ToListAsync(ct);
        var votes = await dbContext.RecipeVotes.ToListAsync(ct);
        var selected = events.Where(e =>
            e.Status is CalendarEventStatus.Planned or CalendarEventStatus.Locked or CalendarEventStatus.Cooked)
            .SelectMany(e => e.Dishes)
            .Select(d => d.RecipeId).ToHashSet();
        var history = await dbContext.WeeklyHouseholdInterests.Where(x => x.WeekStartDate == monday).ToDictionaryAsync(x => x.RecipeId, ct);
        foreach (var group in votes.GroupBy(v => v.RecipeId))
        {
            var likes = group.Count(v => v.Vote == VoteType.Like);
            history.TryGetValue(group.Key, out var row);
            if (likes == 0)
            {
                if (row is not null) dbContext.WeeklyHouseholdInterests.Remove(row);
                continue;
            }
            if (row is null)
            {
                row = new WeeklyHouseholdInterest { WeekStartDate = monday, RecipeId = group.Key };
                dbContext.WeeklyHouseholdInterests.Add(row);
            }
            row.PositiveCount = likes;
            row.Selected = selected.Contains(group.Key);
            row.CapturedAt = clock.UtcNow;
            row.CloseId = state.RoundId;
        }
        var counts = votes.Where(v => v.Vote == VoteType.Like).GroupBy(v => v.RecipeId).ToDictionary(g => g.Key, g => g.Count());
        // Retire the materialized live contribution with the round. Preserve cooked
        // affinity; legacy facts lack a decomposition, so rebuild that component.
        var facts = await dbContext.RecipeSearchAffinityFacts.ToListAsync(ct);
        var cookedCounts = await dbContext.SupperDishes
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
            : await dbContext.HostingOccasions.AsNoTracking()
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
        dbContext.RecipeVotes.RemoveRange(votes);
        await dbContext.SaveChangesAsync(ct);
        await ScheduleRevisionClock.BumpAsync(dbContext, ct);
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
                await dbContext.SaveChangesAsync(ct);
                await ScheduleRevisionClock.BumpAsync(dbContext, ct);
            }
        }
        if (state.WeekStartDate is { } staleOwner && staleOwner < currentMonday && staleOwner != excludeMonday)
        {
            state.WeekStartDate = null;
            state.RoundId = Guid.NewGuid();
            state.HistoryGeneration = Guid.NewGuid();
            await dbContext.SaveChangesAsync(ct);
            await ScheduleRevisionClock.BumpAsync(dbContext, ct);
            changed = true;
        }
        return (closedMondays, changed);
    }

    public async Task CloseExpiredVotingRoundsAsync(CancellationToken ct = default)
    {
        var context = calendar.Capture(clock.UtcNow);
        var currentMonday = context.CurrentWeekStartDate;
        List<DateOnly> closedMondays;
        bool changed;
        await using (var transaction = await VotingBoundary.BeginAsync(dbContext, ct))
        {
            var expiredPlans = await dbContext.WeeklyPlans
                .Where(p => p.Status == WeeklyPlanStatus.VotingOpen && p.WeekStartDate < currentMonday)
                .OrderBy(p => p.WeekStartDate)
                .ToListAsync(ct);
            var existingState = await dbContext.VotingRoundStates.AsNoTracking().SingleOrDefaultAsync(ct);
            if (expiredPlans.Count == 0 && (existingState?.WeekStartDate is not { } owner || owner >= currentMonday))
                return;

            var state = await VotingBoundary.StateAsync(dbContext, ct);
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
            await publisher.PublishWeekUpdatedAsync(await scheduleRead.ReadScheduleAsync(offset, context));
            await publisher.PublishFillTheGapInvalidatedAsync(offset, closedMonday);
        }
        await publisher.PublishAllSuggestionsInvalidatedAsync();
    }

    private static int GetWeekOffset(DateOnly monday, DeploymentCalendarContext context) =>
        (monday.DayNumber - context.ReferenceWeekStartDate.DayNumber) / 7;
}

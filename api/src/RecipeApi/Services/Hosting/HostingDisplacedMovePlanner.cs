using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Models;

namespace RecipeApi.Services.Hosting;

public static class HostingDisplacedMovePlanner
{
    public static async Task EnsureWeeklyPlanExistsAsync(RecipeDbContext txDb, DateOnly monday, DateTimeOffset now, CancellationToken ct)
    {
        if (!await txDb.WeeklyPlans.AnyAsync(p => p.WeekStartDate == monday, ct))
        {
            txDb.WeeklyPlans.Add(new WeeklyPlan
            {
                Id = Guid.NewGuid(),
                WeekStartDate = monday,
                Status = WeeklyPlanStatus.Draft,
                CreatedAt = now,
            });
            await txDb.SaveChangesAsync(ct);
        }
    }

    public static async Task<(DateOnly LandingDate, List<(CalendarEvent Entry, DateOnly LandingDate)> ChainMoves)> PlanDisplacedTomorrowAsync(
        RecipeDbContext txDb,
        Guid movingOccasionId,
        Guid? movingHostEntryId,
        DateOnly targetHostingDate,
        CalendarEvent displacedEntry,
        CancellationToken ct)
    {
        if (displacedEntry.Dishes.Count == 0)
            throw new HostingConflictException("DISPLACED_NOT_MOVABLE", "Non-cooking plans cannot be moved to tomorrow.");
        if (displacedEntry.Status == CalendarEventStatus.Cooked)
            throw new HostingConflictException("DISPLACED_COOKED", "A cooked meal cannot be moved to tomorrow.");
        if (displacedEntry.Status == CalendarEventStatus.AwaitingConsensus)
            throw new HostingConflictException("DISPLACED_AWAITING_CONSENSUS", "A meal awaiting consensus cannot be moved to tomorrow.");

        DateOnly? landingDate = null;
        var moves = new List<(CalendarEvent Entry, DateOnly LandingDate)>();
        CalendarEvent? pendingEntry = null;
        var cursor = targetHostingDate.AddDays(1);

        while (true)
        {
            var entry = await txDb.CalendarEvents
                .Include(e => e.Dishes)
                .SingleOrDefaultAsync(e => e.Date == cursor && e.MealSlot == 0, ct);
            if (entry is not null && entry.Id == movingHostEntryId)
                entry = null;

            var isHosting = cursor == targetHostingDate
                || await txDb.HostingOccasions.AsNoTracking()
                    .AnyAsync(h => h.Id != movingOccasionId && h.Status != "cancelled" && (h.SupperDate == cursor || (entry != null && h.ScheduleEntryId == entry.Id)), ct);
            var isNonCooking = entry is not null
                && entry.Dishes.Count == 0
                && (entry.NonCookingKind is not null || entry.Status == CalendarEventStatus.Skipped);

            if (isHosting || isNonCooking)
            {
                cursor = cursor.AddDays(1);
                continue;
            }

            if (pendingEntry is null)
                landingDate = cursor;
            else
                moves.Add((pendingEntry, cursor));

            if (entry is null)
                break;

            if (entry.Status == CalendarEventStatus.Cooked)
                throw new HostingConflictException("DISPLACED_CHAIN_BLOCKED", "A cooked meal blocks this move. Your plan has not changed.");
            if (entry.Status == CalendarEventStatus.AwaitingConsensus)
                throw new HostingConflictException("DISPLACED_CHAIN_BLOCKED", "A meal is still awaiting the family’s choice. Your plan has not changed.");

            pendingEntry = entry;
            cursor = cursor.AddDays(1);
        }

        return (landingDate!.Value, moves);
    }

    public static async Task<DateOnly> PlanDisplacedNextWeekAsync(
        RecipeDbContext txDb,
        Guid movingOccasionId,
        Guid? movingHostEntryId,
        DateOnly targetHostingDate,
        CalendarEvent displacedEntry,
        DeploymentCalendarContext context,
        CancellationToken ct)
    {
        if (displacedEntry.Dishes.Count == 0)
            throw new HostingConflictException("DISPLACED_NOT_MOVABLE", "Non-cooking plans cannot be saved for next week.");
        if (displacedEntry.Status == CalendarEventStatus.AwaitingConsensus)
            throw new HostingConflictException("DISPLACED_AWAITING_CONSENSUS", "Meals awaiting consensus cannot be deferred.");

        var nextWeekStart = context.WeekStart(1);
        for (var date = nextWeekStart; ; date = date.AddDays(1))
        {
            if (date == targetHostingDate)
                continue;

            var hasOtherHosting = await txDb.HostingOccasions.AsNoTracking()
                .AnyAsync(h => h.Id != movingOccasionId && h.SupperDate == date && h.Status != "cancelled", ct);
            if (hasOtherHosting)
                continue;

            var hasEvent = await txDb.CalendarEvents.AsNoTracking()
                .AnyAsync(e => e.Date == date && e.Id != movingHostEntryId, ct);
            if (!hasEvent)
                return date;
        }
    }

    public static async Task<DateOnly?> ExecuteDisplacedMoveAsync(
        RecipeDbContext txDb,
        CalendarEvent displacedEntry,
        MoveHostingDisplacedDto displacedReq,
        (DateOnly LandingDate, List<(CalendarEvent Entry, DateOnly LandingDate)> ChainMoves)? tomorrowPlan,
        DateOnly? nextWeekLanding,
        SortedSet<DateOnly> affectedMondays,
        DateTimeOffset now,
        CancellationToken ct)
    {
        if (displacedReq.Action == "tomorrow")
        {
            var (landingDate, chainMoves) = tomorrowPlan!.Value;
            affectedMondays.Add(DeploymentCalendar.Monday(landingDate));
            foreach (var (entry, landing) in chainMoves)
            {
                affectedMondays.Add(DeploymentCalendar.Monday(entry.Date));
                affectedMondays.Add(DeploymentCalendar.Monday(landing));
            }

            foreach (var monday in affectedMondays)
                await EnsureWeeklyPlanExistsAsync(txDb, monday, now, ct);

            for (var i = chainMoves.Count - 1; i >= 0; i--)
            {
                chainMoves[i].Entry.Date = chainMoves[i].LandingDate;
                await txDb.SaveChangesAsync(ct);
            }

            displacedEntry.Date = landingDate;
            await txDb.SaveChangesAsync(ct);
            return landingDate;
        }

        if (displacedReq.Action == "next_week")
        {
            var landingDate = nextWeekLanding!.Value;
            affectedMondays.Add(DeploymentCalendar.Monday(landingDate));
            foreach (var monday in affectedMondays)
                await EnsureWeeklyPlanExistsAsync(txDb, monday, now, ct);

            var recalcIds = ResetCookedPreparation(displacedEntry, displacedReq.CookedDisposition);

            displacedEntry.Date = landingDate;
            await txDb.SaveChangesAsync(ct);

            if (recalcIds.Count > 0)
            {
                foreach (var rid in recalcIds)
                    await RecalculateLastCookedDateAsync(txDb, rid, ct);
                await txDb.SaveChangesAsync(ct);
            }

            return landingDate;
        }

        if (displacedReq.Action == "drop")
        {
            var recalcIds = displacedEntry.Dishes
                .Where(d => displacedEntry.Status == CalendarEventStatus.Cooked || d.PreparedAtUtc is not null)
                .Select(d => d.RecipeId)
                .ToHashSet();

            if (displacedEntry.Dishes.Count > 0)
                txDb.SupperDishes.RemoveRange(displacedEntry.Dishes.ToArray());
            txDb.CalendarEvents.Remove(displacedEntry);
            await txDb.SaveChangesAsync(ct);

            if (recalcIds.Count > 0)
            {
                foreach (var rid in recalcIds)
                    await RecalculateLastCookedDateAsync(txDb, rid, ct);
                await txDb.SaveChangesAsync(ct);
            }

            return null;
        }

        return null;
    }

    public static HashSet<Guid> ResetCookedPreparation(CalendarEvent entry, string? cookedDisposition)
    {
        var wasCooked = entry.Status == CalendarEventStatus.Cooked;
        var preparedDishRecipeIds = entry.Dishes
            .Where(d => d.PreparedAtUtc is not null)
            .Select(d => d.RecipeId)
            .Distinct()
            .ToList();
        var hasAnyPrepared = wasCooked || preparedDishRecipeIds.Count > 0;
        var preservePrepared = hasAnyPrepared && cookedDisposition == "preserve";

        var recalcIds = new HashSet<Guid>();
        if (!hasAnyPrepared || preservePrepared)
            return recalcIds;

        foreach (var rid in preparedDishRecipeIds)
            recalcIds.Add(rid);
        if (wasCooked)
        {
            foreach (var dish in entry.Dishes)
                recalcIds.Add(dish.RecipeId);
        }

        entry.Status = CalendarEventStatus.Planned;
        entry.PreparedOn = null;
        entry.PreparedAtUtc = null;
        entry.PreparedServings = null;
        entry.PreparedOriginalServings = null;
        entry.PreparationPlanToken = null;
        entry.PreparationServingVersion = null;
        foreach (var dish in entry.Dishes)
        {
            dish.PreparedOn = null;
            dish.PreparedAtUtc = null;
        }

        return recalcIds;
    }

    public static async Task RecalculateLastCookedDateAsync(RecipeDbContext txDb, Guid recipeId, CancellationToken ct)
    {
        var recipe = await txDb.Recipes.FindAsync([recipeId], ct);
        if (recipe is null) return;
        var latest = await txDb.SupperDishes
            .Where(d => d.RecipeId == recipeId
                && d.Occurrence!.Status != CalendarEventStatus.Skipped
                && (d.Occurrence.Status == CalendarEventStatus.Cooked
                    || (d.PreparedAtUtc != null && d.Occurrence.Dishes.Count > 1)))
            .Select(d => new { Date = d.PreparedOn ?? d.Occurrence!.Date, d.PreparedAtUtc })
            .ToListAsync(ct);
        recipe.LastCookedDate = latest
            .Select(e => (DateTimeOffset?)(e.PreparedAtUtc ?? new DateTimeOffset(e.Date.ToDateTime(TimeOnly.MinValue), TimeSpan.Zero)))
            .Max();
    }
}

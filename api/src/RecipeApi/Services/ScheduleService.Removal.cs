using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.AspNetCore.WebUtilities;
using RecipeApi.Models;

namespace RecipeApi.Services;

public sealed class RemovalConflictException(string message) : Exception(message);

public partial class ScheduleService
{
    public static bool IsRemovalToken(string? token) => token is { Length: 46 }
        && token.StartsWith("v1.", StringComparison.Ordinal)
        && token.AsSpan(3).IndexOfAnyExcept("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-".AsSpan()) < 0;

    internal static string PlanToken(CalendarEvent entry)
    {
        var dishes = SupperDishes.Order(entry.Dishes)
            .Select(d => new { d.RecipeId, d.Role, IsHeadline = d.Position == 0 })
            .ToArray();

        // Stable field order and persisted values only; no recipe details or dish preparation timestamps.
        var snapshot = JsonSerializer.SerializeToUtf8Bytes(new
        {
            entry.Id,
            entry.Date,
            entry.MealSlot,
            entry.Status,
            entry.NonCookingKind,
            entry.NonCookingLabel,
            entry.VoteCount,
            entry.CandidateIds,
            entry.PreparedOn,
            entry.PreparedAtUtc,
            entry.PreparedServings,
            entry.PreparedOriginalServings,
            entry.PreparationPlanToken,
            entry.PreparationServingVersion,
            Dishes = dishes,
        });
        return "v1." + WebEncoders.Base64UrlEncode(SHA256.HashData(snapshot));
    }

    /// <summary>
    /// Dish-independent occurrence state token for cooking preparation: rejects occurrence status or
    /// non-cooking changes (such as Planned -> Locked) without invalidating sibling dish additions.
    /// </summary>
    internal static string PreparationPlanToken(CalendarEvent entry)
    {
        var snapshot = JsonSerializer.SerializeToUtf8Bytes(new
        {
            entry.Id,
            entry.Date,
            entry.MealSlot,
            entry.Status,
            entry.NonCookingKind,
            entry.NonCookingLabel,
            entry.PreparedOn,
            entry.PreparedAtUtc,
            entry.PreparedServings,
            entry.PreparedOriginalServings,
            entry.PreparationPlanToken,
            entry.PreparationServingVersion,
        });
        return "v1." + WebEncoders.Base64UrlEncode(SHA256.HashData(snapshot));
    }

    private async Task<CalendarEvent> RemoveExpectedSupperAsync(DateOnly date, string token)
    {
        try
        {
            var entry = await _dbContext.CalendarEvents.AsNoTracking()
                .Include(e => e.Dishes)
                .SingleOrDefaultAsync(e => e.Date == date && e.MealSlot == 0);
            if (entry is null || PlanToken(entry) != token)
                throw new RemovalConflictException("That supper plan changed. Refresh it before removing it.");
            if (await IsActiveHostingEntryAsync(entry.Id))
                throw new RemovalConflictException("Hosting occasions cannot be removed from the planner directly; cancel the hosting occasion instead.");
            // A scoped service may already track an older read. Compare persisted fields,
            // then replace only that tracked instance before deleting the matching entry.
            var tracked = _dbContext.CalendarEvents.Local.FirstOrDefault(e => e.Id == entry.Id);
            if (tracked is not null) _dbContext.Entry(tracked).State = EntityState.Detached;
            foreach (var trackedDish in _dbContext.SupperDishes.Local.Where(d => d.OccurrenceId == entry.Id).ToArray())
                _dbContext.Entry(trackedDish).State = EntityState.Detached;
            var recalcIds = entry.Dishes
                .Where(d => entry.Status == CalendarEventStatus.Cooked || d.PreparedAtUtc is not null)
                .Select(d => d.RecipeId)
                .ToHashSet();
            if (entry.Dishes.Count > 0)
                _dbContext.SupperDishes.RemoveRange(entry.Dishes.ToArray());
            _dbContext.CalendarEvents.Remove(entry);
            await _dbContext.SaveChangesAsync();
            if (recalcIds.Count > 0)
            {
                foreach (var recipeId in recalcIds)
                    await RecalculateLastCookedDateAsync(recipeId, CancellationToken.None);
                await _dbContext.SaveChangesAsync();
            }
            return entry;
        }
        catch (Exception ex) when (IsAssignmentRace(ex))
        {
            _dbContext.ChangeTracker.Clear();
            throw new RemovalConflictException("That supper plan changed. Refresh it before removing it.");
        }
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

}

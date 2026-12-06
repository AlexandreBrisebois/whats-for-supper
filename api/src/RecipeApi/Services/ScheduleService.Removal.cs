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
}

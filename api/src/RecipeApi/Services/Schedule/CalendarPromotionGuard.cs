using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Models;

namespace RecipeApi.Services;

public sealed class CalendarPromotionGuard(RecipeDbContext db, IClock clock, DeploymentCalendar calendar)
{
    public async Task<HashSet<Guid>> GetBlockedRecipeIdsAsync(int? selectedWeekOffset = null, CancellationToken ct = default)
    {
        var today = calendar.Capture(clock.UtcNow).Today;
        var monday = today.AddDays(-((int)today.DayOfWeek + 6) % 7 + (selectedWeekOffset ?? 0) * 7);
        var sunday = monday.AddDays(6);

        var ids = await db.SupperDishes.AsNoTracking()
            .Where(dish => dish.Occurrence != null &&
                ((dish.Occurrence.Date >= today &&
                  (dish.Occurrence.Status == CalendarEventStatus.Planned ||
                   dish.Occurrence.Status == CalendarEventStatus.Locked ||
                   dish.Occurrence.Status == CalendarEventStatus.AwaitingConsensus)) ||
                 (dish.Occurrence.Date >= monday &&
                  dish.Occurrence.Date <= sunday &&
                  dish.Occurrence.Status == CalendarEventStatus.Cooked)))
            .Select(dish => dish.RecipeId)
            .Distinct()
            .ToListAsync(ct);

        return ids.ToHashSet();
    }

    public async Task<HashSet<Guid>> GetDiscoveryBlockedRecipeIdsAsync(DateOnly currentMonday, DateOnly? votingOpenMonday, CancellationToken ct = default)
    {
        var today = calendar.Capture(clock.UtcNow).Today;
        var currentSunday = currentMonday.AddDays(6);
        var votingSunday = votingOpenMonday?.AddDays(6);

        var ids = await db.SupperDishes.AsNoTracking()
            .Where(dish => dish.Occurrence != null &&
                ((dish.Occurrence.Date >= today &&
                  (dish.Occurrence.Status == CalendarEventStatus.Planned ||
                   dish.Occurrence.Status == CalendarEventStatus.Locked)) ||
                 (dish.Occurrence.Date >= currentMonday &&
                  dish.Occurrence.Date <= currentSunday &&
                  (dish.Occurrence.Status == CalendarEventStatus.Planned ||
                   dish.Occurrence.Status == CalendarEventStatus.Locked ||
                   dish.Occurrence.Status == CalendarEventStatus.Cooked)) ||
                 (votingOpenMonday != null && votingSunday != null &&
                  dish.Occurrence.Date >= votingOpenMonday.Value &&
                  dish.Occurrence.Date <= votingSunday.Value &&
                  (dish.Occurrence.Status == CalendarEventStatus.Planned ||
                   dish.Occurrence.Status == CalendarEventStatus.Locked ||
                   dish.Occurrence.Status == CalendarEventStatus.Cooked))))
            .Select(dish => dish.RecipeId)
            .Distinct()
            .ToListAsync(ct);

        return ids.ToHashSet();
    }
}

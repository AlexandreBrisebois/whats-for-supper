using System.Text.Json;
using Microsoft.EntityFrameworkCore;

namespace RecipeApi.Services;

public partial class ScheduleService
{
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
}

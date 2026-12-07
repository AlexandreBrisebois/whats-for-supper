using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Infrastructure;

namespace RecipeApi.Services;

/// <summary>
/// Recomputes the pre-aggregated grocery list stored in <c>weekly_plans.grocery_items</c>
/// whenever the recipe assignments for a week change.
/// </summary>
public class GroceryRecomputeService(
    RecipeDbContext db,
    IClock clock,
    DeploymentCalendar calendar,
    GroceryCheckCoordinator groceryChecks,
    GroceryWeekPlanReconciler planReconciler,
    IScheduleEventPublisher? publisher)
{
    /// <summary>
    /// Recomputes <c>grocery_items</c> for the week starting on <paramref name="monday"/>.
    /// Creates the <c>weekly_plans</c> row if it does not yet exist.
    /// </summary>
    public Task RecomputeForWeekAsync(DateOnly monday, CancellationToken ct, DeploymentCalendarContext? context = null, bool presentationChanged = false)
    {
        context ??= calendar.Capture(clock.UtcNow);
        return groceryChecks.ProcessWeekAsync(monday, async fresh =>
        {
            var (plan, groceryState, changedState) = await planReconciler.RecomputeAndSaveAsync(fresh, monday, ct);
            GroceryCheckCoordinator.SynchronizeTrackedPlan(db, monday, plan.GroceryState, plan.GroceryItems, plan.GroceryListVersion, plan);
            return (plan, groceryState, changedState);
        }, ct, async result =>
        {
            if ((result.changedState || presentationChanged) && publisher is not null)
                await publisher.PublishGroceryRowsUpdatedAsync(GetWeekOffset(monday, context), GroceryRowState.Snapshot(result.plan, clock.UtcNow));
        });
    }

    /// <summary>
    /// Finds all weeks whose pre-computed grocery list contains <paramref name="normalizedKey"/>
    /// and recomputes each affected week.
    /// Called after a human reclassification to propagate the corrected section.
    /// </summary>
    public virtual async Task RecomputeForIngredientAsync(string normalizedKey, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(normalizedKey))
            return;

        var affectedMondays = await GroceryAffectedWeekFinder.FindWeeksForIngredientAsync(db, normalizedKey, ct);
        foreach (var monday in affectedMondays)
        {
            await RecomputeForWeekAsync(monday, ct);
        }
    }

    public async Task RecomputeForFoodAsync(Guid foodId, CancellationToken ct)
    {
        var weeks = await GroceryAffectedWeekFinder.FindWeeksForFoodAsync(db, foodId, ct);
        foreach (var week in weeks)
            await RecomputeForWeekAsync(week, ct, presentationChanged: true);
    }

    // ── Helpers ──────────────────────────────────────────────────────────────

    internal static string[] CategoryKeys(string name) => GroceryLineAggregator.CategoryKeys(name);

    private static int GetWeekOffset(DateOnly monday, DeploymentCalendarContext context) =>
        (monday.DayNumber - context.ReferenceWeekStartDate.DayNumber) / 7;
}

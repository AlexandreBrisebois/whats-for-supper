using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;

namespace RecipeApi.Services;

/// <summary>
/// Resolves which weekly plans are affected by an ingredient reclassification
/// or canonical food update.
/// </summary>
internal static class GroceryAffectedWeekFinder
{
    internal static async Task<List<DateOnly>> FindWeeksForIngredientAsync(
        RecipeDbContext db, string normalizedKey, CancellationToken ct)
    {
        // EF InMemory provider does not support JsonContains. Use string contains fallback in tests.
        if ((db.Database.ProviderName?.Contains("InMemory", StringComparison.OrdinalIgnoreCase)).GetValueOrDefault())
        {
            return await db.WeeklyPlans
                .Where(p => p.GroceryItems != null && p.GroceryItems.Contains(normalizedKey))
                .Select(p => p.WeekStartDate)
                .Distinct()
                .ToListAsync(ct);
        }

        var containsPayload = JsonSerializer.Serialize(new[] { new { normalizedKey } });
        return await db.WeeklyPlans
            .Where(p => p.GroceryItems != null && EF.Functions.JsonContains(p.GroceryItems, containsPayload))
            .Select(p => p.WeekStartDate)
            .Distinct()
            .ToListAsync(ct);
    }

    internal static async Task<DateOnly[]> FindWeeksForFoodAsync(
        RecipeDbContext db, Guid foodId, CancellationToken ct)
    {
        var recipes = await db.Recipes.AsNoTracking().Where(recipe => recipe.StructuredContent != null).ToArrayAsync(ct);
        var ids = recipes.Where(recipe => StructuredRecipeContentStore.Read(recipe)!.IngredientLines.Any(line => line.Shopping.FoodId == foodId))
            .Select(recipe => recipe.Id).ToArray();
        var dates = await db.SupperDishes.AsNoTracking()
            .Where(dish => ids.Contains(dish.RecipeId) && dish.Occurrence != null)
            .Select(dish => dish.Occurrence!.Date)
            .Distinct()
            .ToArrayAsync(ct);
        var plans = await db.WeeklyPlans.AsNoTracking().ToArrayAsync(ct);
        return dates.Select(DeploymentCalendar.Monday)
            .Concat(plans.Where(plan => GroceryRowState.Rows(plan).Any(row => row.FoodId == foodId)).Select(plan => plan.WeekStartDate))
            .Distinct().Order().ToArray();
    }
}

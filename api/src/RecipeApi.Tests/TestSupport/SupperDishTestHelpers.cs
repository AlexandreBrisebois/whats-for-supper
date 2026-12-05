global using RecipeApi.Tests.TestSupport;

using RecipeApi.Data;
using RecipeApi.Models;

namespace RecipeApi.Tests.TestSupport;

internal static class SupperDishTestHelpers
{
    public static void SetSingleDish(RecipeDbContext db, CalendarEvent entry, Guid? recipeId)
    {
        var existing = db.SupperDishes.Where(d => d.OccurrenceId == entry.Id).ToList();
        if (existing.Count > 0)
            db.SupperDishes.RemoveRange(existing);
        entry.Dishes.Clear();
        if (recipeId is { } id)
        {
            var dish = new SupperDish { OccurrenceId = entry.Id, RecipeId = id, Role = "main", Position = 0 };
            entry.Dishes.Add(dish);
            db.SupperDishes.Add(dish);
        }
    }
    public static List<SupperDish> SingleDish(
        Guid? recipeId,
        string role = "main",
        DateOnly? preparedOn = null,
        DateTimeOffset? preparedAtUtc = null,
        Recipe? recipe = null) =>
        recipeId is { } id
            ?
            [
                new SupperDish
                {
                    RecipeId = id,
                    Role = role,
                    Position = 0,
                    PreparedOn = preparedOn,
                    PreparedAtUtc = preparedAtUtc,
                    Recipe = recipe,
                },
            ]
            : [];

    public static Guid? HeadlineRecipeId(this CalendarEvent entry) =>
        entry.Dishes
            .OrderBy(d => d.Position)
            .ThenBy(d => d.RecipeId)
            .FirstOrDefault()
            ?.RecipeId;

    public static Recipe? HeadlineRecipe(this CalendarEvent entry) =>
        entry.Dishes
            .OrderBy(d => d.Position)
            .ThenBy(d => d.RecipeId)
            .FirstOrDefault()
            ?.Recipe;
}
